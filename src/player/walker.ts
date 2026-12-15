import * as THREE from 'three';
import type { World } from '../world/world';

const EYE_HEIGHT = 1.62;
const WALK_SPEED = 1.75;
const SLOW_SPEED = 0.75;
const BODY_RADIUS = 0.34;
const LOOK_SENSITIVITY = 0.0022;
const PITCH_LIMIT = 1.05;

export class Walker {
  readonly position = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  distance = 0;
  onFootstep: (() => void) | null = null;

  private velocity = new THREE.Vector3();
  private keys = new Set<string>();
  private bob = 0;
  private bobSign = 1;
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };
  private autoWalk = false;
  private lastTouchAt = 0;
  private world: World;
  private canvas: HTMLCanvasElement;
  private locked = false;

  constructor(canvas: HTMLCanvasElement, world: World) {
    this.canvas = canvas;
    this.world = world;
    this.bind();
  }

  setPosition(x: number, z: number) {
    this.position.set(x, 0, z);
  }

  private bind() {
    window.addEventListener('keydown', (event) => {
      this.keys.add(event.code);
      if (event.code === 'Space') event.preventDefault();
    });
    window.addEventListener('keyup', (event) => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.keys.clear());

    this.canvas.addEventListener('click', () => {
      if (!this.locked && this.canvas.requestPointerLock) {
        void this.canvas.requestPointerLock();
      }
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
    });

    document.addEventListener('mousemove', (event) => {
      if (!this.locked) return;
      this.look(event.movementX, event.movementY);
    });

    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') return;
      const now = performance.now();
      if (now - this.lastTouchAt < 320) this.autoWalk = !this.autoWalk;
      this.lastTouchAt = now;
      this.dragging = true;
      this.lastPointer = { x: event.clientX, y: event.clientY };
    });

    this.canvas.addEventListener('pointermove', (event) => {
      if (!this.dragging || event.pointerType === 'mouse') return;
      const dx = event.clientX - this.lastPointer.x;
      const dy = event.clientY - this.lastPointer.y;
      this.lastPointer = { x: event.clientX, y: event.clientY };
      this.look(dx * 1.8, dy * 1.8);
    });

    const endDrag = () => {
      this.dragging = false;
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  private look(dx: number, dy: number) {
    this.yaw -= dx * LOOK_SENSITIVITY;
    this.pitch -= dy * LOOK_SENSITIVITY;
    this.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, this.pitch));
  }

  private inputVector(): THREE.Vector2 {
    const forward =
      this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.autoWalk ? 1 : 0;
    const back = this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0;
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0;
    return new THREE.Vector2(right - left, forward - back);
  }

  update(dt: number) {
    const input = this.inputVector();
    const slow = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = slow ? SLOW_SPEED : WALK_SPEED;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wishX = input.x * cos - input.y * sin;
    const wishZ = -input.x * sin - input.y * cos;

    const len = Math.hypot(wishX, wishZ);
    const targetX = len > 0 ? (wishX / len) * speed : 0;
    const targetZ = len > 0 ? (wishZ / len) * speed : 0;

    const smoothing = 1 - Math.exp(-dt * 4.5);
    this.velocity.x += (targetX - this.velocity.x) * smoothing;
    this.velocity.z += (targetZ - this.velocity.z) * smoothing;

    const stepX = this.velocity.x * dt;
    const stepZ = this.velocity.z * dt;

    if (stepX !== 0 && this.world.canStand(this.position.x + stepX, this.position.z, BODY_RADIUS)) {
      this.position.x += stepX;
    } else {
      this.velocity.x *= 0.2;
    }
    if (stepZ !== 0 && this.world.canStand(this.position.x, this.position.z + stepZ, BODY_RADIUS)) {
      this.position.z += stepZ;
    } else {
      this.velocity.z *= 0.2;
    }

    const travelled = Math.hypot(stepX, stepZ);
    this.distance += travelled;

    const moving = Math.hypot(this.velocity.x, this.velocity.z);
    this.bob += dt * moving * 4.1;
    const nextSign = Math.sin(this.bob) > 0 ? 1 : -1;
    if (nextSign !== this.bobSign && moving > 0.25) {
      this.bobSign = nextSign;
      this.onFootstep?.();
    }
  }

  applyToCamera(camera: THREE.PerspectiveCamera) {
    const moving = Math.hypot(this.velocity.x, this.velocity.z);
    const sway = Math.sin(this.bob) * 0.022 * Math.min(moving / WALK_SPEED, 1);
    const roll = Math.cos(this.bob * 0.5) * 0.006 * Math.min(moving / WALK_SPEED, 1);
    camera.position.set(this.position.x, EYE_HEIGHT + sway, this.position.z);
    camera.rotation.set(this.pitch, this.yaw, roll, 'YXZ');
  }

  get eyePosition(): THREE.Vector3 {
    return new THREE.Vector3(this.position.x, EYE_HEIGHT, this.position.z);
  }
}
