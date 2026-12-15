#!/usr/bin/env node
/**
 * Renders the ambience to a file without opening the walker.
 *
 *   npm run render:audio -- --seconds 150 --seed 7
 *
 * It bundles src/audio/render-entry.ts, serves it, opens headless Chrome, waits
 * for the page to post the rendered WAV back, and converts it to mp3 when
 * ffmpeg is on the PATH. The patch rendered here is the same code the app plays.
 */

import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(import.meta.dirname, '..');

const options = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) {
    options.set(token.slice(2), next);
    i += 1;
  } else {
    options.set(token.slice(2), 'true');
  }
}

const seconds = Number(options.get('seconds') ?? 150);
const seed = Number(options.get('seed') ?? 7);
const outDir = path.resolve(root, options.get('out') ?? 'out');
const makeMp3 = !options.has('no-mp3');
const workDir = path.resolve(root, '.render');
const bundlePath = path.join(workDir, 'bundle.js');
const wavPath = path.join(outDir, 'liminal-audio.wav');
const mp3Path = path.join(outDir, 'liminal-audio.mp3');
const port = Number(options.get('port') ?? 5199);

const chromeCandidates = [
  process.env.CHROME,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const chrome = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chrome) {
  console.error('No Chrome or Chromium found. Set CHROME=/path/to/chrome.');
  process.exit(1);
}

const esbuild = path.join(root, 'node_modules', '.bin', 'esbuild');
if (!existsSync(esbuild)) {
  console.error('esbuild is missing. Run npm install first.');
  process.exit(1);
}

await mkdir(workDir, { recursive: true });
await mkdir(outDir, { recursive: true });
await rm(wavPath, { force: true });

const build = spawnSync(
  esbuild,
  ['src/audio/render-entry.ts', '--bundle', '--format=esm', '--target=es2022', '--log-level=warning', `--outfile=${bundlePath}`],
  { cwd: root, stdio: 'inherit' },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const html = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>rendering</title></head>
  <body style="font: 14px monospace; background: #111; color: #ddd">
    <p id="status">rendering ${seconds}s, seed ${seed}</p>
    <script type="module" src="/bundle.js"></script>
    <script type="module">
      const status = document.getElementById('status');
      try {
        const result = await window.renderAudio(${seconds}, ${seed});
        status.textContent = 'done ' + JSON.stringify(result);
        document.title = 'done';
      } catch (error) {
        status.textContent = 'error: ' + (error && error.message ? error.message : error);
        document.title = 'error';
        console.error(error);
      }
    </script>
  </body>
</html>`;

let finished;
const done = new Promise((resolve) => {
  finished = resolve;
});

const server = createServer(async (request, response) => {
  if (request.method === 'POST' && request.url === '/wav') {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    await writeFile(wavPath, body);
    response.writeHead(200, { 'access-control-allow-origin': '*' });
    response.end('ok');
    finished({ bytes: body.length });
    return;
  }
  if (request.url === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(html);
    return;
  }
  if (request.url === '/bundle.js') {
    response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
    response.end(await readFile(bundlePath));
    return;
  }
  response.writeHead(404);
  response.end('not found');
});

await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
console.log(`serving on http://127.0.0.1:${port}, rendering ${seconds}s at seed ${seed}`);

const profileDir = path.join(workDir, 'chrome-profile');
const browser = spawn(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profileDir}`,
    `http://127.0.0.1:${port}/`,
  ],
  { stdio: 'ignore' },
);

let timeoutId;
const timeout = new Promise((_, reject) => {
  timeoutId = setTimeout(() => reject(new Error('render timed out')), Math.max(120, seconds) * 1000 + 180000);
  timeoutId.unref?.();
});

let result;
try {
  result = await Promise.race([done, timeout]);
} finally {
  clearTimeout(timeoutId);
  browser.kill('SIGKILL');
  server.close();
}

console.log(`wrote ${wavPath} (${(result.bytes / 1e6).toFixed(1)} MB)`);

const ffmpeg = ['/opt/instinct/media/bin/ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(existsSync) ?? 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status === 0;

if (hasFfmpeg) {
  const levels = spawnSync(ffmpeg, ['-hide_banner', '-i', wavPath, '-af', 'volumedetect', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  for (const line of `${levels.stderr}`.split('\n')) {
    if (line.includes('mean_volume') || line.includes('max_volume')) console.log(line.trim());
  }

  if (makeMp3) {
    const encode = spawnSync(
      ffmpeg,
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', '192k', mp3Path],
      { stdio: 'inherit' },
    );
    if (encode.status !== 0) {
      console.error('mp3 encoding failed');
      process.exit(1);
    }
    console.log(`wrote ${mp3Path}`);
  }
} else {
  console.log('ffmpeg not found, leaving the WAV only');
}
