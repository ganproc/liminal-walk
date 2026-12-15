import { encodeWav, renderPiece } from './render';

/**
 * Entry point for the offline renderer: renders the piece in the browser, then
 * posts the WAV back to the small server that scripts/render-audio.mjs runs.
 */

async function renderAudio(seconds: number, seed: number) {
  const started = performance.now();
  const buffer = await renderPiece(seconds, seed);
  const wav = encodeWav(buffer);
  const body = new Blob([wav as unknown as BlobPart], { type: 'audio/wav' });
  const response = await fetch('/wav', { method: 'POST', body });
  return {
    ok: response.ok,
    bytes: wav.byteLength,
    seconds,
    seed,
    renderMs: Math.round(performance.now() - started),
  };
}

(window as unknown as { renderAudio: typeof renderAudio }).renderAudio = renderAudio;
