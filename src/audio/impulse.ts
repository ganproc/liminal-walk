import * as Tone from 'tone';
import { mulberry32 } from './rng';

/**
 * Impulse responses are generated rather than loaded, for the same reason the
 * textures are: the repository carries no assets.
 *
 * The tail is decaying noise pushed through a one-pole filter whose cutoff
 * falls as the tail gets quieter, which is what makes a long hall sound like
 * air moving rather than like a hiss with an envelope on it.
 */

export interface ImpulseOptions {
  /** Length of the tail in seconds. */
  seconds: number;
  /** Time in seconds for the tail to fall by 60 dB. */
  decay: number;
  /** Gap before the first reflection, in seconds. */
  preDelay: number;
  seed: number;
}

export function createImpulseResponse({ seconds, decay, preDelay, seed }: ImpulseOptions): AudioBuffer {
  const rate = Tone.getContext().sampleRate;
  const length = Math.max(2, Math.round(seconds * rate));
  const pre = Math.max(1, Math.round(preDelay * rate));
  const buffer = Tone.getContext().createBuffer(2, length, rate);

  for (let channel = 0; channel < 2; channel++) {
    const rng = mulberry32(seed + channel * 7919);
    const data = buffer.getChannelData(channel);

    let filtered = 0;
    let peak = 0;
    for (let i = pre; i < length; i++) {
      const t = (i - pre) / rate;
      const envelope = Math.exp((-6.9 * t) / decay);
      const noise = rng() * 2 - 1;
      // bright at the start of the tail, dark by the end of it
      const coefficient = 0.05 + 0.45 * Math.exp(-t * 0.8);
      filtered += coefficient * (noise - filtered);
      const value = filtered * envelope;
      data[i] = value;
      if (Math.abs(value) > peak) peak = Math.abs(value);
    }

    // a handful of discrete early reflections, so the room has walls
    for (let r = 0; r < 16; r++) {
      const at = pre + Math.round((0.006 + rng() * 0.09) * rate);
      const sign = rng() > 0.5 ? 1 : -1;
      if (at < length) data[at] += sign * (0.12 + rng() * 0.3);
    }

    const normalise = peak > 0 ? 0.82 / peak : 1;
    for (let i = 0; i < length; i++) data[i] *= normalise;
  }

  return buffer;
}

/**
 * Vinyl and tape surface: a low bed of noise with sparse clicks scattered over
 * it. Looped, so the clicks never repeat at a rate you can count.
 */
export function createCrackleBuffer(seconds: number, seed: number): AudioBuffer {
  const rate = Tone.getContext().sampleRate;
  const length = Math.round(seconds * rate);
  const buffer = Tone.getContext().createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  const rng = mulberry32(seed);

  for (let i = 0; i < length; i++) data[i] = (rng() * 2 - 1) * 0.014;

  const clicks = Math.round(seconds * 22);
  for (let c = 0; c < clicks; c++) {
    const at = Math.floor(rng() * (length - 512));
    const amplitude = 0.1 + rng() * 0.45;
    const span = 8 + Math.floor(rng() * 90);
    for (let i = 0; i < span; i++) {
      data[at + i] += (rng() * 2 - 1) * amplitude * Math.exp(-i / (span * 0.3));
    }
  }

  // soften the loop point so the bed does not tick once per cycle
  const fade = Math.round(rate * 0.02);
  for (let i = 0; i < fade; i++) {
    const gain = i / fade;
    data[i] *= gain;
    data[length - 1 - i] *= gain;
  }

  return buffer;
}
