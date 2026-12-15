import * as Tone from 'tone';

/**
 * Room tone: a slowly drifting chord bed, two layers of noise and a sub drone,
 * all fed through one long reverb so nothing ever arrives dry.
 */

const CHORDS: string[][] = [
  ['D2', 'A2', 'F3', 'C4', 'E4'],
  ['Bb1', 'F2', 'D3', 'A3', 'C4'],
  ['G1', 'D2', 'Bb2', 'F3', 'A3'],
  ['A1', 'E2', 'C3', 'G3', 'B3'],
  ['F1', 'C2', 'Ab2', 'Eb3', 'G3'],
];

const SHIMMER = ['D5', 'F5', 'A5', 'C6', 'E6', 'G5'];

export class Ambience {
  private started = false;
  private master: Tone.Gain | null = null;
  private reverb: Tone.Reverb | null = null;
  private pad: Tone.PolySynth<Tone.Synth> | null = null;
  private sub: Tone.Oscillator | null = null;
  private hiss: Tone.Noise | null = null;
  private rumble: Tone.Noise | null = null;
  private footsteps: Tone.NoiseSynth | null = null;
  private chordIndex = 0;
  private loopId: number | null = null;
  private shimmerId: number | null = null;

  get isRunning(): boolean {
    return this.started;
  }

  async start(): Promise<void> {
    if (this.started) return;
    await Tone.start();

    const limiter = new Tone.Limiter(-2).toDestination();
    const master = new Tone.Gain(0.0001);
    master.connect(limiter);

    const reverb = new Tone.Reverb({ decay: 13, preDelay: 0.07, wet: 0.92 });
    await reverb.generate();
    reverb.connect(master);

    const padFilter = new Tone.Filter({ frequency: 620, type: 'lowpass', rolloff: -24, Q: 0.6 });
    padFilter.connect(reverb);

    const pad = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'sine' },
      envelope: { attack: 9, decay: 7, sustain: 0.72, release: 18 },
      volume: -20,
    });
    pad.connect(padFilter);

    const sub = new Tone.Oscillator({ frequency: 41.2, type: 'sine', volume: -26 });
    const subGain = new Tone.Gain(0.5).connect(reverb);
    sub.connect(subGain);
    sub.start();

    const rumble = new Tone.Noise({ type: 'brown', volume: -30 });
    const rumbleFilter = new Tone.Filter({ frequency: 190, type: 'lowpass', rolloff: -12 });
    const rumbleGain = new Tone.Gain(0.5);
    rumble.chain(rumbleFilter, rumbleGain, reverb);
    rumble.start();

    const hiss = new Tone.Noise({ type: 'pink', volume: -34 });
    const hissFilter = new Tone.Filter({ frequency: 780, type: 'bandpass', Q: 0.4 });
    const hissGain = new Tone.Gain(0.28);
    hiss.chain(hissFilter, hissGain, reverb);
    hiss.start();

    const hissLfo = new Tone.LFO({ frequency: 0.031, min: 320, max: 1150 });
    hissLfo.connect(hissFilter.frequency);
    hissLfo.start();

    const padLfo = new Tone.LFO({ frequency: 0.017, min: -26, max: -16 });
    padLfo.connect(pad.volume);
    padLfo.start();

    const footsteps = new Tone.NoiseSynth({
      noise: { type: 'brown' },
      envelope: { attack: 0.004, decay: 0.13, sustain: 0, release: 0.08 },
      volume: -30,
    });
    const stepFilter = new Tone.Filter({ frequency: 420, type: 'lowpass', rolloff: -12 });
    const stepGain = new Tone.Gain(0.5);
    footsteps.chain(stepFilter, stepGain, reverb);

    this.master = master;
    this.reverb = reverb;
    this.pad = pad;
    this.sub = sub;
    this.hiss = hiss;
    this.rumble = rumble;
    this.footsteps = footsteps;

    this.playChord();
    this.loopId = window.setInterval(() => this.playChord(), 26000);
    this.shimmerId = window.setInterval(() => this.playShimmer(), 41000);

    master.gain.rampTo(0.85, 9);
    this.started = true;
  }

  private playChord() {
    if (!this.pad) return;
    const chord = CHORDS[this.chordIndex % CHORDS.length];
    this.chordIndex += 1;
    this.pad.triggerAttackRelease(chord, 34, undefined, 0.55 + Math.random() * 0.2);
  }

  private playShimmer() {
    if (!this.pad) return;
    if (Math.random() > 0.6) return;
    const note = SHIMMER[Math.floor(Math.random() * SHIMMER.length)];
    this.pad.triggerAttackRelease(note, 12, undefined, 0.18);
  }

  step() {
    if (!this.footsteps) return;
    this.footsteps.triggerAttackRelease(0.12, undefined, 0.35 + Math.random() * 0.25);
  }

  dispose() {
    if (this.loopId !== null) window.clearInterval(this.loopId);
    if (this.shimmerId !== null) window.clearInterval(this.shimmerId);
    this.pad?.dispose();
    this.sub?.dispose();
    this.hiss?.dispose();
    this.rumble?.dispose();
    this.footsteps?.dispose();
    this.reverb?.dispose();
    this.master?.dispose();
    this.started = false;
  }
}
