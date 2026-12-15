import * as THREE from 'three';
import { Ambience } from './audio/ambience';
import { MAX_LIGHTS, createLightState, createPostPipeline, createSurfaceMaterial, syncLights } from './render/ps1';
import { buildSurfaces } from './render/textures';
import { Walker } from './player/walker';
import { World, type WorldMaterials } from './world/world';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const veil = document.getElementById('veil') as HTMLDivElement;
const enterButton = document.getElementById('enter') as HTMLButtonElement;
const depthLabel = document.getElementById('depth') as HTMLSpanElement;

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

enterButton.addEventListener('click', () => {
  if (started) return;
  started = true;
  veil.classList.add('gone');
  void ambience.start();
  canvas.requestPointerLock?.();
});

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
