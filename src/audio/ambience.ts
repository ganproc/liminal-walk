import * as Tone from 'tone';
import { buildAmbience, type AmbienceGraph } from './patch';
import { Score } from './score';

/**
 * Live playback. The score is generated a few seconds ahead of the clock and
 * handed to the graph, so nothing is scheduled inside the audio thread and a
 * stalled frame only ever delays music that has not started yet.
 */

const PUMP_INTERVAL_MS = 5000;
const SCHEDULE_AHEAD = 26;

export class Ambience {
  private started = false;
  private graph: AmbienceGraph | null = null;
  private score: Score | null = null;
  private origin = 0;
  private timer: number | null = null;

  get isRunning(): boolean {
    return this.started;
  }

  async start(): Promise<void> {
    if (this.started) return;
    await Tone.start();

    const seed = 1 + Math.floor(Math.random() * 100000);
    this.origin = Tone.now() + 0.2;
    this.graph = buildAmbience({ seed, startAt: this.origin });
    this.score = new Score(seed);

    this.graph.fadeIn(8);
    this.pump();
    this.timer = window.setInterval(() => this.pump(), PUMP_INTERVAL_MS);
    this.started = true;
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
    this.timer = null;
    this.graph?.dispose();
    this.graph = null;
    this.score = null;
    this.started = false;
  }
}
