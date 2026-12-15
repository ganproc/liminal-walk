import * as Tone from 'tone';
import { buildAmbience, type AmbienceGraph } from './patch';
import { Score } from './score';

/**
 * Live playback. The score is generated a few seconds ahead of the clock and
 * handed to the graph, so nothing is scheduled inside the audio thread and a
 * stalled frame only ever delays music that has not started yet.
 *
 * Starting audio in a browser is the fragile part of this file, and so is
 * staying started. Three things go wrong and all of them used to fail silently:
 *
 * 1. The autoplay gate. Chrome keeps `AudioContext.resume()` pending for as
 *    long as its policy is blocking the context, so awaiting it can hang
 *    forever without ever resolving or rejecting. The only reliable signal is
 *    the context's own state, so it is polled, with a deadline.
 * 2. A graph that is running but silent. Nothing about the API says the
 *    output is audible, so the mix is metered for the first few seconds and a
 *    flat line is reported as a failure.
 * 3. A context that stops running mid-walk. The browser can drop an audio
 *    context back to `suspended` at any time (an output device that comes or
 *    goes, an audio service that restarts, a policy that changes its mind),
 *    and the meter is useless for noticing it: an analyser on a suspended
 *    context keeps returning the last block it saw, so it reads as though the
 *    music is still playing. That is why the state is watched, not just the
 *    level, and why the context is asked to resume until it does.
 *
 * Either way the caller gets an `AudioStartError` it can show, or a status it
 * can put on the HUD, instead of a walk with no sound and no explanation.
 */

const PUMP_INTERVAL_MS = 5000;
const SCHEDULE_AHEAD = 26;
/** How long to keep asking the browser to start audio before giving up. */
const START_TIMEOUT_MS = 4000;
/** How long to listen to the finished graph before calling it silent. */
const SILENCE_WINDOW_MS = 12000;
/** Anything above this counts as sound: -80 dBFS, well under the noise beds. */
const SILENCE_FLOOR = 1e-4;
/** How often the running audio path checks itself. */
const SUPERVISE_INTERVAL_MS = 500;
/** How often to ask a context that is not running to resume. */
const RESUME_RETRY_MS = 1000;
/** How long a context may sit outside `running` before it is reported as a failure. */
const INTERRUPT_REPORT_MS = 6000;
/** How long the mix may sit below the floor, once it has been audible, before it is treated as dropped. */
const DROP_WINDOW_MS = 2500;
/** How long to wait after one recovery attempt before calling a drop permanent. */
const DROP_REPORT_MS = 6000;

export type AudioProblem = 'blocked' | 'failed' | 'silent' | 'interrupted' | 'dropped';

/** What the audio path is doing right now, for the HUD. */
export type AudioStatus = 'running' | 'interrupted' | 'quiet';

export class AudioStartError extends Error {
  readonly problem: AudioProblem;

  constructor(problem: AudioProblem, message: string) {
    super(message);
    this.problem = problem;
    this.name = 'AudioStartError';
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export class Ambience {
  private started = false;
  private graph: AmbienceGraph | null = null;
  private score: Score | null = null;
  private origin = 0;
  private timer: number | null = null;
  private supervisor: number | null = null;
  private failure: AudioStartError | null = null;

  /** When the graph started, for the "never made a sound" deadline. */
  private beganAt = 0;
  /** True once the mix has been audible at least once. */
  private wasAudible = false;
  /** When the mix fell below the floor, or 0 while it is audible. */
  private quietSince = 0;
  /** When the context left `running`, or 0 while it is running. */
  private downSince = 0;
  private lastResumeAt = 0;
  /** When the bed was last restruck to recover from a gap. */
  private recoveryAt = 0;
  /** The chord the walk is currently on, so a gap can be filled without clashing. */
  private lastChord = 0;
  private status: AudioStatus = 'running';

  /** Called if the graph turns out to be silent after it started. */
  onProblem: ((problem: AudioStartError) => void) | null = null;
  /** Called when the audio path changes state, so the HUD can say so. */
  onStatus: ((status: AudioStatus) => void) | null = null;

  get isRunning(): boolean {
    return this.started;
  }

  /** The last start failure, if any. */
  get problem(): AudioStartError | null {
    return this.failure;
  }

  /** RMS of the finished mix, for the level meter on the HUD. */
  get level(): number {
    return this.graph?.level() ?? 0;
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.failure = null;
    await this.confirmRunning();

    try {
      const seed = 1 + Math.floor(Math.random() * 100000);
      this.origin = Tone.now() + 0.2;
      this.graph = buildAmbience({ seed, startAt: this.origin });
      this.score = new Score(seed);
      this.graph.fadeIn(8);
      this.pump();
      this.timer = window.setInterval(() => this.pump(), PUMP_INTERVAL_MS);
      this.started = true;
      this.beganAt = performance.now();
      this.supervisor = window.setInterval(this.supervise, SUPERVISE_INTERVAL_MS);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.failure = new AudioStartError('failed', `building the audio graph threw: ${detail}`);
      this.dispose();
      throw this.failure;
    }
  }

  /**
   * Wait for the context to actually be running. The resume promise is not
   * trusted on its own: Chrome leaves it pending while the autoplay policy
   * blocks audio, so the state is what gets polled.
   */
  private async confirmRunning(): Promise<void> {
    const context = Tone.getContext();
    const state = (): string => String(context.state);

    if (state() === 'running') return;

    void context.resume().catch(() => undefined);
    const deadline = performance.now() + START_TIMEOUT_MS;
    while (state() !== 'running' && performance.now() < deadline) {
      await sleep(100);
      if (state() !== 'running') void context.resume().catch(() => undefined);
    }

    if (state() !== 'running') {
      this.failure = new AudioStartError(
        'blocked',
        `the browser would not start the audio context (it stayed "${state()}" for ${START_TIMEOUT_MS / 1000}s)`,
      );
      throw this.failure;
    }
  }

  /**
   * The live path checking itself for as long as the walk lasts. Two failures
   * matter, and they are different:
   *
   * - The context stops running. Everything is scheduled against a clock that
   *   is no longer moving, so the walk is silent, and the analyser cannot see
   *   it because it keeps reporting the last block it saw. Only the state can
   *   tell us, and asking to resume is the only thing that can fix it.
   * - The context is running and the mix is not. That is a real silence: the
   *   mix is metered, and the bed is restruck once before it is called.
   */
  private supervise = () => {
    if (!this.started || !this.graph) return;

    const context = Tone.getContext();
    const state = String(context.state);
    const now = performance.now();

    if (state !== 'running') {
      if (this.downSince === 0) {
        this.downSince = now;
        this.lastResumeAt = 0;
        console.warn(`[liminal walk] the audio context left "running" and is now "${state}"; asking it to resume`);
        this.setStatus('interrupted');
      }

      if (now - this.lastResumeAt > RESUME_RETRY_MS) {
        this.lastResumeAt = now;
        void context.resume().catch(() => undefined);
      }

      if (!this.failure && now - this.downSince > INTERRUPT_REPORT_MS) {
        this.report(
          new AudioStartError(
            'interrupted',
            `the audio context has been "${state}" for ${Math.round((now - this.downSince) / 1000)}s, so the music is paused; it is being asked to resume once a second`,
          ),
        );
      }
      return;
    }

    if (this.downSince !== 0) {
      const down = ((now - this.downSince) / 1000).toFixed(1);
      this.downSince = 0;
      this.failure = null;
      console.log(`[liminal walk] the audio context is running again after ${down}s; restarting the bed`);
      this.setStatus('running');
      this.restart();
      return;
    }

    const level = this.graph.level();

    if (level > SILENCE_FLOOR) {
      this.wasAudible = true;
      if (this.quietSince !== 0) {
        this.quietSince = 0;
        this.setStatus('running');
      }
      return;
    }

    if (!this.wasAudible) {
      const waited = now - this.beganAt;
      if (waited >= SILENCE_WINDOW_MS && !this.failure) {
        this.report(
          new AudioStartError(
            'silent',
            `the audio context is running but the mix stayed at ${level.toExponential(2)} rms for ${Math.round(waited / 1000)}s`,
          ),
        );
      }
      return;
    }

    if (this.quietSince === 0) {
      this.quietSince = now;
      this.setStatus('quiet');
      console.warn(`[liminal walk] the mix fell to ${level.toExponential(2)} rms while the context is running; watching it`);
      return;
    }

    const quiet = now - this.quietSince;
    if (quiet > DROP_WINDOW_MS && this.recoveryAt < this.quietSince) {
      console.warn(`[liminal walk] the mix has been quiet for ${(quiet / 1000).toFixed(1)}s; restriking the bed`);
      this.restart();
      return;
    }

    if (quiet > DROP_WINDOW_MS + DROP_REPORT_MS && !this.failure) {
      this.report(
        new AudioStartError(
          'dropped',
          `the mix fell to ${level.toExponential(2)} rms and stayed there for ${(quiet / 1000).toFixed(1)}s with the context still running`,
        ),
      );
    }
  };

  private setStatus(status: AudioStatus) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus?.(status);
  }

  private report(problem: AudioStartError) {
    this.failure = problem;
    console.error('[liminal walk]', problem.message);
    this.onProblem?.(problem);
  }

  /** Put the bed back immediately, so a gap is not a silence you can count. */
  private restart() {
    if (!this.graph || !this.score) return;
    const at = Tone.now() + 0.08;
    this.pump();
    this.graph.restrike(this.lastChord, at);
    this.recoveryAt = performance.now();
  }

  private pump() {
    if (!this.graph || !this.score) return;
    const until = Tone.now() - this.origin + SCHEDULE_AHEAD;
    const events = this.score.advance(until);
    const now = Tone.now() - this.origin;
    for (const event of events) {
      if (event.kind === 'chord' && event.time <= now) this.lastChord = event.chord;
    }
    this.graph.schedule(events, this.origin);
  }

  step() {
    if (!this.graph) return;
    this.graph.footstep(Tone.now() + 0.02);
  }

  dispose() {
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.supervisor !== null) window.clearInterval(this.supervisor);
    this.timer = null;
    this.supervisor = null;
    this.graph?.dispose();
    this.graph = null;
    this.score = null;
    this.started = false;
  }
}
