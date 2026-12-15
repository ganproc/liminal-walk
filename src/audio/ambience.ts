import * as Tone from 'tone';
import { buildAmbience, type AmbienceGraph } from './patch';
import { Score } from './score';

/**
 * Live playback. The score is generated a few seconds ahead of the clock and
 * handed to the graph, so nothing is scheduled inside the audio thread and a
 * stalled frame only ever delays music that has not started yet.
 *
 * Starting audio in a browser is the fragile part of this file. Two things go
 * wrong and both of them used to fail silently:
 *
 * 1. The autoplay gate. Chrome keeps `AudioContext.resume()` pending for as
 *    long as its policy is blocking the context, so awaiting it can hang
 *    forever without ever resolving or rejecting. The only reliable signal is
 *    the context's own state, so it is polled, with a deadline.
 * 2. A graph that is running but silent. Nothing about the API says the
 *    output is audible, so the mix is metered for the first few seconds and a
 *    flat line is reported as a failure.
 *
 * Either way the caller gets an `AudioStartError` it can show, instead of a
 * walk with no sound and no explanation.
 */

const PUMP_INTERVAL_MS = 5000;
const SCHEDULE_AHEAD = 26;
/** How long to keep asking the browser to start audio before giving up. */
const START_TIMEOUT_MS = 4000;
/** How long to listen to the finished graph before calling it silent. */
const SILENCE_WINDOW_MS = 12000;
/** Anything above this counts as sound: -80 dBFS, well under the noise beds. */
const SILENCE_FLOOR = 1e-4;

export type AudioProblem = 'blocked' | 'failed' | 'silent';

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
  private checkTimer: number | null = null;
  private failure: AudioStartError | null = null;

  /** Called if the graph turns out to be silent after it started. */
  onProblem: ((problem: AudioStartError) => void) | null = null;

  get isRunning(): boolean {
    return this.started;
  }

  /** The last start failure, if any. */
  get problem(): AudioStartError | null {
    return this.failure;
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
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.failure = new AudioStartError('failed', `building the audio graph threw: ${detail}`);
      this.dispose();
      throw this.failure;
    }

    this.watchForSilence();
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
   * The graph is running; check that it is also audible. The fade-in takes
   * eight seconds, so the window is generous and the floor is far below the
   * level of the noise beds alone.
   */
  private watchForSilence(): void {
    const began = performance.now();
    let loudest = 0;

    const tick = () => {
      this.checkTimer = null;
      const level = this.graph?.level() ?? 0;
      if (level > loudest) loudest = level;

      if (loudest > SILENCE_FLOOR) return;

      const waited = performance.now() - began;
      if (waited >= SILENCE_WINDOW_MS) {
        this.failure = new AudioStartError(
          'silent',
          `the audio context is running but the mix stayed at ${loudest.toExponential(2)} rms for ${Math.round(waited / 1000)}s`,
        );
        console.error('[liminal walk]', this.failure.message);
        this.onProblem?.(this.failure);
        return;
      }

      this.checkTimer = window.setTimeout(tick, 500);
    };

    this.checkTimer = window.setTimeout(tick, 500);
  }

  private pump() {
    if (!this.graph || !this.score) return;
    const until = Tone.now() - this.origin + SCHEDULE_AHEAD;
    this.graph.schedule(this.score.advance(until), this.origin);
  }

  step() {
    if (!this.graph) return;
    this.graph.footstep(Tone.now() + 0.02);
  }

  dispose() {
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.checkTimer !== null) window.clearTimeout(this.checkTimer);
    this.timer = null;
    this.checkTimer = null;
    this.graph?.dispose();
    this.graph = null;
    this.score = null;
    this.started = false;
  }
}
