import * as Tone from 'tone';
import { buildAmbience } from './patch';
import { Score } from './score';

/**
 * Offline render of the same patch the app plays, used to produce a listenable
 * file without walking around for two minutes. See scripts/render-audio.mjs.
 */

export const RENDER_SAMPLE_RATE = 48000;

export async function renderPiece(seconds: number, seed: number): Promise<AudioBuffer> {
  const rendered = await Tone.Offline(
    async () => {
      const graph = buildAmbience({ seed, startAt: 0 });
      graph.schedule(new Score(seed).advance(seconds), 0);
      graph.fadeIn(7);
    },
    seconds,
    2,
    RENDER_SAMPLE_RATE,
  );

  const buffer = rendered.get();
  if (!buffer) throw new Error('offline render returned no audio');
  return buffer;
}

/** 16-bit PCM WAV, so the render can be converted or played anywhere. */
export function encodeWav(buffer: AudioBuffer): Uint8Array {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const view = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  write(0, 'RIFF');
  view.setUint32(4, 36 + frames * channels * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, frames * channels * 2, true);

  const data: Float32Array[] = [];
  for (let channel = 0; channel < channels; channel++) data.push(buffer.getChannelData(channel));

  let offset = 44;
  for (let frame = 0; frame < frames; frame++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, data[channel][frame]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Uint8Array(view.buffer);
}
