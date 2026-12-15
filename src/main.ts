import * as THREE from 'three';
import { Ambience, AudioStartError, type AudioStatus } from './audio/ambience';
import { MAX_LIGHTS, createLightState, createPostPipeline, createSurfaceMaterial, syncLights } from './render/ps1';
import { buildSurfaces } from './render/textures';
import { Walker } from './player/walker';
import { World, type WorldMaterials } from './world/world';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const veil = document.getElementById('veil') as HTMLDivElement;
const enterButton = document.getElementById('enter') as HTMLButtonElement;
const depthLabel = document.getElementById('depth') as HTMLSpanElement;
const soundLabel = document.getElementById('sound') as HTMLSpanElement;
const notice = document.getElementById('notice') as HTMLParagraphElement;
const silentButton = document.getElementById('silent') as HTMLButtonElement;
const hud = document.getElementById('hud') as HTMLDivElement;

// A small live meter next to the distance. If the walk ever goes quiet again,
// this is what says whether the engine is still producing sound (the output
// device is the problem) or has actually stopped (the engine is).
const meter = document.createElement('span');
const meterFill = document.createElement('i');
meter.className = 'meter idle';
meter.appendChild(meterFill);
hud.insertBefore(meter, soundLabel);

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setClearColor(0x05060a, 1);
renderer.autoClear = false;

const camera = new THREE.PerspectiveCamera(72, 1, 0.08, 70);

const fogColor = new THREE.Color(0x06070b);
const ambient = new THREE.Color(0x111620);
const lights = createLightState();

const surfaces = buildSurfaces();
const snap = new THREE.Vector2(320, 200);

const make = (map: THREE.Texture, tint: number, emissive = false) =>
  createSurfaceMaterial({ map, tint, emissive, fogColor, fogDensity: 0.05, ambient, lights, snap });

const materials: WorldMaterials = {
  wall: make(surfaces.wall, 0.82),
  wallAlt: make(surfaces.wallAlt, 0.78),
  floor: make(surfaces.floor, 0.9),
  ceiling: make(surfaces.ceiling, 0.78),
  door: make(surfaces.door, 1.0),
  trim: make(surfaces.trim, 0.95),
  light: make(surfaces.light, 1.0, true),
  puddle: make(surfaces.puddle, 1.0),
};

const world = new World(materials, 2);
const scene = world.scene;
const walker = new Walker(canvas, world);
const ambience = new Ambience();
walker.onFootstep = () => ambience.step();

const pipeline = createPostPipeline(renderer, scene, camera, 200);

const spawn = world.findSpawn();
walker.setPosition(spawn.x, spawn.z);
world.update(new THREE.Vector3(spawn.x, 0, spawn.z), 40);

const resize = () => {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
  pipeline.resize(width, height);
};
window.addEventListener('resize', resize);
resize();

let started = false;
let fade = 0;
let elapsed = 0;
let last = performance.now();
let shownLevel = 0;

const enter = () => {
  started = true;
  veil.classList.add('gone');
  canvas.requestPointerLock?.();
};

const explain = (problem: AudioStartError): string => {
  switch (problem.problem) {
    case 'blocked':
      return 'the browser blocked sound. allow audio for this page, then click try again.';
    case 'silent':
      return 'the sound engine is running but nothing is coming out of it. that is a bug here, not your setup.';
    case 'interrupted':
      return 'the browser paused the audio and will not let it start again. click try again, or check that this page is allowed to play sound.';
    case 'dropped':
      return 'the sound engine stopped part way through. that is a bug here, not your setup.';
    default:
      return `sound could not start: ${problem.message}`;
  }
};

const statusText: Record<AudioStatus, string> = {
  running: '',
  interrupted: ' \u00b7 sound paused by the browser',
  quiet: ' \u00b7 engine quiet',
};

ambience.onStatus = (status) => {
  soundLabel.textContent = statusText[status];
  meter.classList.toggle('idle', status !== 'running');
};

/**
 * Audio is started, and confirmed, before the veil lifts. If it does not start,
 * the reason is shown on the veil instead of handing over a silent walk.
 */
const begin = async () => {
  if (started) return;
  enterButton.disabled = true;
  notice.hidden = true;
  try {
    await ambience.start();
  } catch (error) {
    const problem = error instanceof AudioStartError ? error : new AudioStartError('failed', String(error));
    console.error('[liminal walk] audio did not start:', problem.message);
    notice.textContent = explain(problem);
    notice.hidden = false;
    silentButton.hidden = false;
    enterButton.disabled = false;
    enterButton.textContent = 'try again';
    return;
  }
  enter();
  meter.classList.remove('idle');
};

enterButton.addEventListener('click', () => {
  void begin();
});

silentButton.addEventListener('click', () => {
  enter();
});

// the graph can also fall quiet after a successful start, so say so if it does
ambience.onProblem = (problem) => {
  console.error('[liminal walk] audio went quiet:', problem.message);
  soundLabel.textContent = ' \u00b7 no sound';
  meter.classList.add('idle');
};

const flicker = (base: number, phase: number, rate: number, dead: boolean, t: number): number => {
  if (dead) return 0;
  const slow = 0.82 + 0.18 * Math.sin(t * rate + phase);
  const fast = 0.94 + 0.06 * Math.sin(t * 11.3 + phase * 3.1);
  const dropout = Math.sin(t * 0.37 + phase * 7.0) > 0.995 ? 0.25 : 1;
  return base * slow * fast * dropout;
};

const frame = () => {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  elapsed += dt;

  if (started) {
    walker.update(dt);
    fade = Math.min(1, fade + dt * 0.45);
  }

  walker.applyToCamera(camera);
  world.update(walker.position, 2);

  const nearby = world.nearbyLights(walker.eyePosition, MAX_LIGHTS);
  lights.count = nearby.length;
  for (let i = 0; i < MAX_LIGHTS; i++) {
    const source = nearby[i];
    if (!source) {
      lights.powers[i] = 0;
      continue;
    }
    lights.positions[i].copy(source.position);
    lights.colors[i].copy(source.color);
    lights.powers[i] = flicker(source.base, source.phase, source.rate, source.dead, elapsed);
    lights.radii[i] = 7.6;
  }

  for (const material of Object.values(materials)) syncLights(material, lights);

  pipeline.render(fade, elapsed);

  depthLabel.textContent = `${Math.floor(walker.distance)} m`;

  if (ambience.isRunning) {
    shownLevel = Math.max(ambience.level, shownLevel * 0.92);
    const db = 20 * Math.log10(Math.max(shownLevel, 1e-5));
    meterFill.style.width = `${Math.max(0, Math.min(1, (db + 55) / 55)) * 100}%`;
  }

  requestAnimationFrame(frame);
};

requestAnimationFrame(frame);

// Exposed for local inspection from the console and for automated captures.
interface LiminalDebug {
  walker: Walker;
  world: World;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  ambience: Ambience;
}
(window as unknown as { __liminal: LiminalDebug }).__liminal = { walker, world, camera, renderer, scene, ambience };
