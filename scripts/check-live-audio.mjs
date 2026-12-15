#!/usr/bin/env node
/**
 * Checks the audio the way a person hears it: the real dev build, in headless
 * Chrome, started by clicking *begin* the way the user does, then the finished
 * mix metered every 200 ms and summarised per second.
 *
 * The offline renderer (scripts/render-audio.mjs) proves the patch makes music.
 * It cannot prove the live path keeps making it, because it has no gesture gate,
 * no AudioContext state to lose and no wall clock. This is the check that can.
 *
 *   npm run check:audio                          # 30 seconds, must stay audible
 *   npm run check:audio -- --seconds 60
 *   npm run check:audio -- --suspend-at 2       # drop the context at 2 s
 *   npm run check:audio -- --suspend-at 2 --refuse-resume
 *
 * Exit code is 0 only if the walk stayed audible for the whole run.
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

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

const seconds = Number(options.get('seconds') ?? 30);
const suspendAt = Number(options.get('suspend-at') ?? 0);
const refuseResume = options.has('refuse-resume');
const sampleMs = 200;
/** Anything above this counts as sound: -80 dBFS, well under the noise beds. */
const FLOOR = 1e-4;
/** The master fades in over eight seconds, so the first moments are meant to be quiet. */
const FADE_SECONDS = 2;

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

const vite = path.join(root, 'node_modules', '.bin', 'vite');
if (!existsSync(vite)) {
  console.error('vite is missing. Run npm install first.');
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const port = 5197;
const devtoolsPort = 9336;
const children = [];
const stop = () => {
  for (const child of children) child.kill('SIGKILL');
};

const dev = spawn(vite, ['--port', String(port), '--strictPort', '--logLevel', 'warn'], {
  cwd: root,
  stdio: ['ignore', 'ignore', 'pipe'],
});
children.push(dev);

const serverUp = async () => {
  for (let i = 0; i < 200; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return;
    } catch {
      /* not yet */
    }
    await sleep(100);
  }
  throw new Error('the dev server never came up');
};

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method) {
        this.events.push(message);
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`timed out on ${method}`));
        }
      }, 60000);
    });
  }
}

const main = async () => {
  await serverUp();

  mkdirSync(path.join(root, '.render'), { recursive: true });

  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--window-size=900,600',
      `--remote-debugging-port=${devtoolsPort}`,
      `--user-data-dir=${path.join(root, '.render', 'chrome-check-profile')}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  children.push(browser);

  let ws;
  for (let i = 0; i < 200; i += 1) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json();
      if (info.webSocketDebuggerUrl) {
        ws = new WebSocket(info.webSocketDebuggerUrl);
        break;
      }
    } catch {
      /* not yet */
    }
    await sleep(100);
  }
  if (!ws) throw new Error('Chrome devtools never came up');
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve);
    ws.addEventListener('error', reject);
  });

  const cdp = new Cdp(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => cdp.send(method, params, sessionId);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');

  // every AudioContext the page creates is kept, and every uncaught error is
  // recorded, before any module runs
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__ctxs = [];
      window.__errors = [];
      window.addEventListener('error', (e) => window.__errors.push('error: ' + (e.message || '')));
      window.addEventListener('unhandledrejection', (e) =>
        window.__errors.push('rejection: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))));
      for (const name of ['AudioContext', 'webkitAudioContext']) {
        const Original = window[name];
        if (!Original) continue;
        const Wrapped = function (...args) { const context = new Original(...args); window.__ctxs.push(context); return context; };
        Wrapped.prototype = Original.prototype;
        Object.setPrototypeOf(Wrapped, Original);
        window[name] = Wrapped;
      }
    `,
  });

  await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await sleep(2500);

  const evaluate = async (expression, awaitPromise = false) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  };

  const button = await evaluate(`(() => {
    const element = document.getElementById('enter');
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  if (!button) throw new Error('the begin button is not on the page');

  for (const type of ['mousePressed', 'mouseReleased']) {
    await send('Input.dispatchMouseEvent', { type, x: button.x, y: button.y, button: 'left', clickCount: 1 });
  }

  const suspend = suspendAt > 0
    ? `setTimeout(() => {
        const context = window.__ctxs[0];
        ${refuseResume ? 'context.resume = () => Promise.reject(new Error("refused by the test"));' : ''}
        context.suspend();
      }, ${Math.round(suspendAt * 1000)});`
    : '';

  const samples = await evaluate(`(async () => {
    ${suspend}
    const out = [];
    const began = performance.now();
    while (performance.now() - began < ${seconds * 1000}) {
      const ambience = window.__liminal && window.__liminal.ambience;
      let level = null;
      try { level = ambience && ambience.graph ? ambience.graph.level() : null; } catch { level = null; }
      const context = window.__ctxs[0];
      out.push({
        ms: Math.round(performance.now() - began),
        level,
        state: context ? context.state : 'none',
        hud: (document.getElementById('sound') || {}).textContent || '',
        notice: document.getElementById('notice').hidden === false ? document.getElementById('notice').textContent : '',
      });
      await new Promise((resolve) => setTimeout(resolve, ${sampleMs}));
    }
    return out;
  })()`, true);

  const buckets = new Map();
  for (const sample of samples) {
    const second = Math.floor(sample.ms / 1000);
    const bucket = buckets.get(second) ?? { second, peak: 0, running: 0, samples: 0, state: sample.state, hud: sample.hud, notice: sample.notice };
    if (typeof sample.level === 'number') bucket.peak = Math.max(bucket.peak, sample.level);
    bucket.samples += 1;
    if (sample.state === 'running') bucket.running += 1;
    bucket.state = sample.state;
    bucket.hud = sample.hud;
    bucket.notice = sample.notice;
    buckets.set(second, bucket);
  }
  const perSecond = [...buckets.values()];

  console.log(`live audio, ${seconds}s, ${suspendAt > 0 ? `context suspended at ${suspendAt}s${refuseResume ? ' and refused' : ''}` : 'no interference'}`);
  console.log('  sec   peak rms   context     hud');
  for (const bucket of perSecond) {
    const peak = bucket.peak.toExponential(2);
    console.log(
      `  ${String(bucket.second).padStart(3)}   ${peak.padEnd(10)} ${bucket.state.padEnd(11)} ${bucket.hud}${bucket.notice ? ` notice=${bucket.notice}` : ''}`,
    );
  }

  const lines = cdp.events
    .filter((event) => event.method === 'Runtime.consoleAPICalled' || event.method === 'Log.entryAdded' || event.method === 'Runtime.exceptionThrown')
    .map((event) => {
      if (event.method === 'Runtime.consoleAPICalled') {
        return `${event.params.type}: ${event.params.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(' ')}`;
      }
      if (event.method === 'Log.entryAdded') return `${event.params.entry.level}: ${event.params.entry.text}`;
      return `exception: ${event.params.exceptionDetails?.text ?? ''}`;
    })
    .filter((line) => line.includes('liminal walk') || line.startsWith('exception'));

  // A second only counts as sound if the context was running through it: an
  // analyser on a suspended context keeps returning the last block it saw, so
  // the level alone would report a paused walk as audible.
  const audible = perSecond.filter((bucket) => bucket.second >= FADE_SECONDS);
  let longestGap = 0;
  let run = 0;
  for (const bucket of audible) {
    if (bucket.peak > FLOOR && bucket.running > 0) {
      run = 0;
      continue;
    }
    run += 1;
    longestGap = Math.max(longestGap, run);
  }
  const problems = perSecond.filter((bucket) => bucket.notice).map((bucket) => bucket.notice);
  const errors = await evaluate('window.__errors || []');

  if (lines.length) {
    console.log('  console:');
    for (const line of lines) console.log(`    ${line}`);
  }

  const alive = longestGap <= 1;
  console.log(`  audible every second after the fade-in: ${alive ? 'yes' : `no, ${longestGap}s in a row with no sound`}`);
  if (problems.length) console.log(`  the veil reported: ${[...new Set(problems)].join(' | ')}`);
  if (errors.length) console.log(`  uncaught: ${JSON.stringify(errors)}`);

  ws.close();
  stop();
  process.exit(alive && problems.length === 0 && errors.length === 0 ? 0 : 1);
};

main().catch((error) => {
  console.error('check failed:', error.message);
  stop();
  process.exit(1);
});
