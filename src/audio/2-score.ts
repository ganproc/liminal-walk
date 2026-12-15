import { between, mulberry32, type Rng } from './rng';

/**
 * The piece as data: a slow progression, a melody that comes back to the same
 * shapes, and a few high notes over the top. Nothing here touches audio, so the
 * live app and an offline render of the same seed hear exactly the same music.
 */

export interface Chord {
  name: string;
  /** Root, two octaves below the pad, carried by the bass. */
  bass: string;
  /** Five-note pad voicing in the tenor register, where the thirds are audible. */
  pad: string[];
}

/** D minor, with the suspended colours that keep it from sounding resolved. */
export const CHORDS: Chord[] = [
  { name: 'Dm9', bass: 'D1', pad: ['D3', 'F3', 'A3', 'C4', 'E4'] },
  { name: 'Bbmaj7', bass: 'Bb1', pad: ['F3', 'A3', 'Bb3', 'D4', 'F4'] },
  { name: 'Gm9', bass: 'G1', pad: ['G3', 'Bb3', 'D4', 'F4', 'A4'] },
  { name: 'Fmaj7', bass: 'F1', pad: ['F3', 'A3', 'C4', 'E4', 'G4'] },
  { name: 'Bbmaj9', bass: 'Bb1', pad: ['Bb3', 'D4', 'F4', 'A4', 'C5'] },
  { name: 'Am9', bass: 'A1', pad: ['A2', 'C3', 'E3', 'G3', 'B3'] },
];

/** Every chord above shares these five notes, so the melody never clashes. */
const PENTATONIC = ['D', 'F', 'G', 'A', 'C'];

interface MotifNote {
  /** Index into PENTATONIC; values of five and up wrap into the next octave. */
  degree: number;
  octave: number;
  beats: number;
}

type Motif = MotifNote[];

const MOTIFS: Record<string, Motif> = {
  // A: the shape the ear should be able to hum back
  A: [
    { degree: 3, octave: 4, beats: 1.7 },
    { degree: 1, octave: 4, beats: 0.8 },
    { degree: 2, octave: 4, beats: 0.8 },
    { degree: 0, octave: 4, beats: 2.8 },
  ],
  // B: the answer, which lands higher and comes down
  B: [
    { degree: 0, octave: 5, beats: 1.2 },
    { degree: 2, octave: 4, beats: 1.0 },
    { degree: 1, octave: 4, beats: 2.6 },
  ],
  // C: the long line, five notes falling
  C: [
    { degree: 2, octave: 4, beats: 0.9 },
    { degree: 4, octave: 5, beats: 0.9 },
    { degree: 3, octave: 4, beats: 0.9 },
    { degree: 1, octave: 4, beats: 0.9 },
    { degree: 0, octave: 4, beats: 3.0 },
  ],
  // D: the one that goes up instead of down
  D: [
    { degree: 3, octave: 5, beats: 1.5 },
    { degree: 2, octave: 5, beats: 0.9 },
    { degree: 0, octave: 5, beats: 1.0 },
    { degree: 1, octave: 5, beats: 2.6 },
  ],
  // E: the closing phrase, back down to the tonic
  E: [
    { degree: 4, octave: 5, beats: 1.1 },
    { degree: 3, octave: 4, beats: 1.0 },
    { degree: 2, octave: 4, beats: 0.9 },
    { degree: 1, octave: 4, beats: 2.8 },
  ],
};

/** A fixed rotation, so the tune repeats and stays recognisable. */
const ROTATION = ['A', 'B', 'A', 'C', 'B', 'A', 'D', 'A', 'E', 'B', 'A', 'C'];

export type AmbienceEvent =
  | { time: number; kind: 'chord'; chord: number; duration: number; velocity: number }
  | { time: number; kind: 'bass'; note: string; duration: number; velocity: number }
  | { time: number; kind: 'melody'; note: string; duration: number; velocity: number }
  | { time: number; kind: 'shimmer'; note: string; duration: number; velocity: number };

/** Seconds per beat of the melody. Slow, but not so slow that it stops being a tune. */
const BEAT = 0.65;
/** The pad is re-struck before the old one has fully gone, so chords hand over. */
export const CHORD_DURATION = 13;
const CHORD_GAP: [number, number] = [11, 14];
const PHRASE_GAP: [number, number] = [6.5, 11];

export class Score {
  private rng: Rng;
  private pending: AmbienceEvent[] = [];
  private chordAt = 0;
  private chordIndex = 0;
  private phraseAt = 4.5;
  private phraseIndex = 0;
  private shimmerAt = 24;

  constructor(seed: number) {
    this.rng = mulberry32(seed);
  }

  /** Every event that starts before `until` seconds into the piece, in time order. */
  advance(until: number): AmbienceEvent[] {
    this.generate(until);
    const due: AmbienceEvent[] = [];
    const later: AmbienceEvent[] = [];
    for (const event of this.pending) {
      if (event.time < until) due.push(event);
      else later.push(event);
    }
    this.pending = later;
    due.sort((a, b) => a.time - b.time);
    return due;
  }

  private generate(until: number) {
    while (this.chordAt < until) {
      const chord = this.chordIndex % CHORDS.length;
      this.pending.push({ time: this.chordAt, kind: 'chord', chord, duration: CHORD_DURATION, velocity: 0.6 });
      this.pending.push({
        time: this.chordAt + 0.25,
        kind: 'bass',
        note: CHORDS[chord].bass,
        duration: CHORD_DURATION - 1.5,
        velocity: 0.72,
      });
      this.chordIndex += 1;
      this.chordAt += between(this.rng, CHORD_GAP[0], CHORD_GAP[1]);
    }

    while (this.phraseAt < until) {
      const motif = MOTIFS[ROTATION[this.phraseIndex % ROTATION.length]];
      const start = this.phraseAt;
      let cursor = start;
      for (const note of motif) {
        const octave = note.octave + Math.floor(note.degree / PENTATONIC.length);
        const name = `${PENTATONIC[note.degree % PENTATONIC.length]}${octave}`;
        this.pending.push({
          time: cursor + between(this.rng, -0.04, 0.04),
          kind: 'melody',
          note: name,
          duration: note.beats * BEAT * 1.4,
          velocity: between(this.rng, 0.5, 0.8),
        });
        cursor += note.beats * BEAT;
      }
      this.phraseIndex += 1;
      this.phraseAt = cursor + between(this.rng, PHRASE_GAP[0], PHRASE_GAP[1]);
    }

    while (this.shimmerAt < until) {
      this.pending.push({
        time: this.shimmerAt,
        kind: 'shimmer',
        note: this.rng() > 0.5 ? 'D6' : 'A5',
        duration: 3.4,
        velocity: 0.26,
      });
      this.shimmerAt += between(this.rng, 32, 56);
    }
  }
}
