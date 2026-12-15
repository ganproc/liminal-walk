import * as Tone from 'tone';
import { createCrackleBuffer, createImpulseResponse } from './impulse';
import { CHORDS, CHORD_DURATION, type AmbienceEvent } from './score';

/**
 * The audio graph. One dry bus and two convolution halls, so everything can be
 * placed somewhere between close and far instead of being either wet or dry.
 */

export interface AmbienceGraph {
  schedule(events: AmbienceEvent[], origin: number): void;
  /** Re-strikes the chord that is already sounding, to fill a gap in the walk. */
  restrike(chord: number, at: number): void;
  footstep(time: number): void;
  fadeIn(seconds: number): void;
  /** RMS of the signal leaving the graph, so the caller can prove it is audible. */
  level(): number;
  dispose(): void;
}

export interface AmbienceOptions {
  seed: number;
  /** Context time at which the continuous layers start. */
  startAt?: number;
}

const up = (note: string, semitones: number): string => Tone.Frequency(note).transpose(semitones).toNote();

export function buildAmbience({ seed, startAt = 0 }: AmbienceOptions): AmbienceGraph {
  const nodes: Tone.ToneAudioNode[] = [];
  const keep = <T extends Tone.ToneAudioNode>(node: T): T => {
    nodes.push(node);
    return node;
  };

  const master = keep(new Tone.Gain(0.0001));
  const highpass = keep(new Tone.Filter({ type: 'highpass', frequency: 34, rolloff: -12 }));
  const tape = keep(new Tone.Distortion({ distortion: 0.06, oversample: '2x', wet: 0.3 }));
  const rolloff = keep(new Tone.Filter({ type: 'lowpass', frequency: 5200, rolloff: -12, Q: 0.5 }));
  const limiter = keep(new Tone.Limiter(-1.5));
  master.chain(highpass, tape, rolloff, limiter, Tone.getDestination());

  // taps the finished mix, after the limiter, so "is it audible" is measured
  // on exactly what reaches the speakers
  const meter = keep(new Tone.Analyser('waveform', 512));
  limiter.connect(meter);

  const dry = keep(new Tone.Gain(0.3)).connect(master);

  const nearHall = keep(
    new Tone.Convolver({ url: createImpulseResponse({ seconds: 3.6, decay: 3.4, preDelay: 0.012, seed: seed + 11 }) }),
  );
  const nearSend = keep(new Tone.Gain(0.55)).connect(nearHall);
  nearHall.connect(master);

  const farHall = keep(
    new Tone.Convolver({ url: createImpulseResponse({ seconds: 11, decay: 9.5, preDelay: 0.08, seed: seed + 29 }) }),
  );
  const farSend = keep(new Tone.Gain(1.0)).connect(farHall);
  farHall.connect(master);

  /** Feeds one voice into the dry bus and both halls at the given weights. */
  const place = (voice: Tone.ToneAudioNode, dryAmount: number, nearAmount: number, farAmount: number) => {
    if (dryAmount > 0) voice.connect(keep(new Tone.Gain(dryAmount)).connect(dry));
    if (nearAmount > 0) voice.connect(keep(new Tone.Gain(nearAmount)).connect(nearSend));
    if (farAmount > 0) voice.connect(keep(new Tone.Gain(farAmount)).connect(farSend));
  };

  // --- pad: the chords -------------------------------------------------------
  // Sawtooth voices detuned against each other give the thirds something to
  // beat against, which is what stops a five-note chord reading as one pitch.
  const pad = keep(
    new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsawtooth', count: 3, spread: 26 },
      envelope: { attack: 4.5, decay: 5, sustain: 0.72, release: 9 },
      volume: -20,
    }),
  );
  const padFilter = keep(new Tone.Filter({ type: 'lowpass', frequency: 1500, rolloff: -24, Q: 0.8 }));
  const padChorus = keep(new Tone.Chorus({ frequency: 0.09, delayTime: 5.5, depth: 0.75, spread: 180, wet: 0.55 }).start());
  const padWobble = keep(new Tone.Vibrato({ frequency: 0.17, depth: 0.06, maxDelay: 0.03, wet: 0.6 }));
  const padGain = keep(new Tone.Gain(0.3));
  pad.chain(padFilter, padChorus, padWobble, padGain);
  place(padGain, 0.55, 0.5, 1);

  // the filter drifts so the chord opens and closes instead of sitting still
  const padSweep = keep(new Tone.LFO({ frequency: 0.034, min: 720, max: 1600, phase: 190 }).start(startAt));
  padSweep.connect(padFilter.frequency);

  // a quieter triangle layer an octave up, for the body of an old radio
  const padAir = keep(
    new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 5.5, decay: 5, sustain: 0.65, release: 9 },
      volume: -32,
    }),
  );
  const padAirGain = keep(new Tone.Gain(0.22));
  padAir.connect(padAirGain);
  place(padAirGain, 0.2, 0.35, 1);

  // --- bass: follows the root, unlike a fixed drone --------------------------
  const bass = keep(
    new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 3.2, decay: 3, sustain: 0.9, release: 9 },
      volume: -15,
    }),
  );
  const bassFilter = keep(new Tone.Filter({ type: 'lowpass', frequency: 240, rolloff: -24 }));
  const bassGain = keep(new Tone.Gain(0.55));
  bass.chain(bassFilter, bassGain);
  place(bassGain, 0.75, 0.35, 0.6);

  // --- melody: a bell with a long delay behind it ----------------------------
  const bell = keep(
    new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2.0,
      modulationIndex: 1.05,
      oscillator: { type: 'sine' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.012, decay: 0.9, sustain: 0.12, release: 2.6 },
      modulationEnvelope: { attack: 0.01, decay: 0.7, sustain: 0.05, release: 1.2 },
      volume: -7,
    }),
  );
  const bellFilter = keep(new Tone.Filter({ type: 'lowpass', frequency: 4200, rolloff: -12, Q: 0.4 }));
  const bellDelay = keep(new Tone.FeedbackDelay({ delayTime: 0.52, feedback: 0.42, wet: 0.34 }));
  const bellPan = keep(new Tone.AutoPanner({ frequency: 0.021, depth: 0.55, wet: 1 }).start(startAt));
  const bellGain = keep(new Tone.Gain(0.8));
  bell.chain(bellFilter, bellDelay, bellPan, bellGain);
  place(bellGain, 0.5, 0.3, 0.65);

  const body = keep(
    new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.06, decay: 1.1, sustain: 0.18, release: 2.2 },
      volume: -20,
    }),
  );
  const bodyGain = keep(new Tone.Gain(0.4));
  body.connect(bodyGain);
  place(bodyGain, 0.5, 0.3, 0.6);

  // --- noise: rumble, air and surface ---------------------------------------
  const rumble = keep(new Tone.Noise({ type: 'brown', volume: -26 }).start(startAt));
  const rumbleFilter = keep(new Tone.Filter({ type: 'lowpass', frequency: 165, rolloff: -24 }));
  const rumbleGain = keep(new Tone.Gain(0.4));
  rumble.chain(rumbleFilter, rumbleGain);
  place(rumbleGain, 0.9, 0.25, 0.4);

  const air = keep(new Tone.Noise({ type: 'pink', volume: -30 }).start(startAt));
  const airFilter = keep(new Tone.Filter({ type: 'bandpass', frequency: 900, Q: 0.45 }));
  const airGain = keep(new Tone.Gain(0.3));
  air.chain(airFilter, airGain);
  place(airGain, 0.35, 0.4, 0.9);
  const airSweep = keep(new Tone.LFO({ frequency: 0.023, min: 420, max: 1350 }).start(startAt));
  airSweep.connect(airFilter.frequency);

  const crackle = keep(new Tone.Player({ url: createCrackleBuffer(13, seed + 53), loop: true, volume: -28 }));
  const crackleFilter = keep(new Tone.Filter({ type: 'highpass', frequency: 700, rolloff: -12 }));
  const crackleGain = keep(new Tone.Gain(0.32));
  crackle.chain(crackleFilter, crackleGain);
  place(crackleGain, 0.85, 0.3, 0.5);
  crackle.start(startAt);

  // --- footsteps -------------------------------------------------------------
  const steps = keep(
    new Tone.NoiseSynth({
      noise: { type: 'brown' },
      envelope: { attack: 0.004, decay: 0.14, sustain: 0, release: 0.09 },
      volume: -28,
    }),
  );
  const stepFilter = keep(new Tone.Filter({ type: 'lowpass', frequency: 430, rolloff: -12 }));
  const stepGain = keep(new Tone.Gain(0.45));
  steps.chain(stepFilter, stepGain);
  place(stepGain, 0.8, 0.45, 0.35);

  const schedule = (events: AmbienceEvent[], origin: number) => {
    for (const event of events) {
      const time = origin + event.time;
      switch (event.kind) {
        case 'chord': {
          const chord = CHORDS[event.chord];
          pad.triggerAttackRelease(chord.pad, event.duration, time, event.velocity);
          padAir.triggerAttackRelease(
            chord.pad.slice(-3).map((note) => up(note, 12)),
            event.duration,
            time,
            event.velocity * 0.8,
          );
          break;
        }
        case 'bass':
          bass.triggerAttackRelease(event.note, event.duration, time, event.velocity);
          break;
        case 'melody':
          bell.triggerAttackRelease(event.note, event.duration, time, event.velocity);
          body.triggerAttackRelease(up(event.note, -12), event.duration * 1.1, time, event.velocity * 0.75);
          break;
        case 'shimmer':
          bell.triggerAttackRelease(event.note, event.duration, time, event.velocity);
          break;
      }
    }
  };

  return {
    schedule,
    restrike: (chord: number, at: number) => {
      const voicing = CHORDS[chord % CHORDS.length];
      pad.triggerAttackRelease(voicing.pad, CHORD_DURATION, at, 0.6);
      padAir.triggerAttackRelease(
        voicing.pad.slice(-3).map((note) => up(note, 12)),
        CHORD_DURATION,
        at,
        0.48,
      );
      bass.triggerAttackRelease(voicing.bass, CHORD_DURATION - 1.5, at + 0.05, 0.72);
    },
    footstep: (time: number) => {
      steps.triggerAttackRelease(0.12, time, 0.4);
    },
    fadeIn: (seconds: number) => {
      master.gain.rampTo(3.3, seconds, startAt);
    },
    level: () => {
      const data = meter.getValue();
      if (!(data instanceof Float32Array)) return 0;
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      return Math.sqrt(sum / data.length);
    },
    dispose: () => {
      for (const node of nodes.reverse()) node.dispose();
    },
  };
}
