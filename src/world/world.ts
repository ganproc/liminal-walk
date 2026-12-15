import * as THREE from 'three';
import {
  CELL,
  CHUNK_CELLS,
  WALL_HEIGHT,
  chunkKey,
  hash,
  hasDoor,
  isFloor,
  isCorridor,
  isLightCell,
  isRoomLightCell,
  isPuddle,
  propKind,
  roomOf,
  roomVariant,
} from './layout';

type BucketName = 'wall' | 'wallAlt' | 'floor' | 'ceiling' | 'door' | 'trim' | 'light' | 'puddle';

interface Bucket {
  pos: number[];
  nrm: number[];
  uv: number[];
  idx: number[];
}

function newBucket(): Bucket {
  return { pos: [], nrm: [], uv: [], idx: [] };
}

export interface LightSource {
  position: THREE.Vector3;
  color: THREE.Color;
  base: number;
  phase: number;
  rate: number;
  dead: boolean;
}

export interface Chunk {
  group: THREE.Group;
  key: string;
  cx: number;
  cy: number;
  lights: LightSource[];
  geometries: THREE.BufferGeometry[];
}

export interface WorldMaterials {
  wall: THREE.ShaderMaterial;
  wallAlt: THREE.ShaderMaterial;
  floor: THREE.ShaderMaterial;
  ceiling: THREE.ShaderMaterial;
  door: THREE.ShaderMaterial;
  trim: THREE.ShaderMaterial;
  light: THREE.ShaderMaterial;
  puddle: THREE.ShaderMaterial;
}

function quad(
  b: Bucket,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  n: THREE.Vector3,
  u0 = 0,
  v0 = 0,
  u1 = 1,
  v1 = 1,
) {
  const base = b.pos.length / 3;
  b.pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
  for (let i = 0; i < 4; i++) b.nrm.push(n.x, n.y, n.z);
  b.uv.push(u0, v1, u1, v1, u1, v0, u0, v0);
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function box(b: Bucket, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
  const hx = sx / 2;
  const hz = sz / 2;
  const x0 = cx - hx;
  const x1 = cx + hx;
  const z0 = cz - hz;
  const z1 = cz + hz;
  const y0 = cy;
  const y1 = cy + sy;

  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  quad(b, v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1), v(0, 0, 1));
  quad(b, v(x1, y0, z0), v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0), v(0, 0, -1));
  quad(b, v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1), v(x0, y1, z0), v(-1, 0, 0));
  quad(b, v(x1, y0, z1), v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), v(1, 0, 0));
  quad(b, v(x0, y1, z1), v(x1, y1, z1), v(x1, y1, z0), v(x0, y1, z0), v(0, 1, 0));
}

const DIRS = [
  { dx: 1, dz: 0, n: new THREE.Vector3(-1, 0, 0) },
  { dx: -1, dz: 0, n: new THREE.Vector3(1, 0, 0) },
  { dx: 0, dz: 1, n: new THREE.Vector3(0, 0, -1) },
  { dx: 0, dz: -1, n: new THREE.Vector3(0, 0, 1) },
];

function buildChunk(cx: number, cy: number, materials: WorldMaterials): Chunk {
  const buckets: Record<BucketName, Bucket> = {
    wall: newBucket(),
    wallAlt: newBucket(),
    floor: newBucket(),
    ceiling: newBucket(),
    door: newBucket(),
    trim: newBucket(),
    light: newBucket(),
    puddle: newBucket(),
  };

  const lights: LightSource[] = [];
  const startX = cx * CHUNK_CELLS;
  const startY = cy * CHUNK_CELLS;

  for (let iy = 0; iy < CHUNK_CELLS; iy++) {
    for (let ix = 0; ix < CHUNK_CELLS; ix++) {
      const gx = startX + ix;
      const gy = startY + iy;
      const x0 = gx * CELL;
      const z0 = gy * CELL;
      const x1 = x0 + CELL;
      const z1 = z0 + CELL;
      const floor = isFloor(gx, gy);

      const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

      if (!floor) {
        // The pier still needs a lid, or the ceiling shows a hole over it.
        const { rx, ry, ix: rix, iy: riy } = roomOf(gx, gy);
        const variant = roomVariant(rx, ry);
        if (variant === 3 && rix === 2 && riy === 2) {
          quad(
            buckets.ceiling,
            V(x0, WALL_HEIGHT, z1),
            V(x1, WALL_HEIGHT, z1),
            V(x1, WALL_HEIGHT, z0),
            V(x0, WALL_HEIGHT, z0),
            V(0, -1, 0),
          );
          quad(
            buckets.wallAlt,
            V(x0 + 0.35, 0, z0 + 0.35),
            V(x1 - 0.35, 0, z0 + 0.35),
            V(x1 - 0.35, WALL_HEIGHT, z0 + 0.35),
            V(x0 + 0.35, WALL_HEIGHT, z0 + 0.35),
            V(0, 0, -1),
          );
          quad(
            buckets.wallAlt,
            V(x1 - 0.35, 0, z1 - 0.35),
            V(x0 + 0.35, 0, z1 - 0.35),
            V(x0 + 0.35, WALL_HEIGHT, z1 - 0.35),
            V(x1 - 0.35, WALL_HEIGHT, z1 - 0.35),
            V(0, 0, 1),
          );
          quad(
            buckets.wallAlt,
            V(x0 + 0.35, 0, z1 - 0.35),
            V(x0 + 0.35, 0, z0 + 0.35),
            V(x0 + 0.35, WALL_HEIGHT, z0 + 0.35),
            V(x0 + 0.35, WALL_HEIGHT, z1 - 0.35),
            V(-1, 0, 0),
          );
          quad(
            buckets.wallAlt,
            V(x1 - 0.35, 0, z0 + 0.35),
            V(x1 - 0.35, 0, z1 - 0.35),
            V(x1 - 0.35, WALL_HEIGHT, z1 - 0.35),
            V(x1 - 0.35, WALL_HEIGHT, z0 + 0.35),
            V(1, 0, 0),
          );
        }
        continue;
      }

      // Floor and ceiling.
      quad(buckets.floor, V(x0, 0, z1), V(x1, 0, z1), V(x1, 0, z0), V(x0, 0, z0), V(0, 1, 0), 0, 0, 2, 2);
      quad(
        buckets.ceiling,
        V(x0, WALL_HEIGHT, z1),
        V(x1, WALL_HEIGHT, z1),
        V(x1, WALL_HEIGHT, z0),
        V(x0, WALL_HEIGHT, z0),
        V(0, -1, 0),
      );

      // Walls wherever the neighbouring cell is solid.
      for (let dir = 0; dir < 4; dir++) {
        const d = DIRS[dir];
        const nx = gx + d.dx;
        const ny = gy + d.dz;
        if (isFloor(nx, ny)) continue;
        const target = hash(gx, gy, 91) < 0.5 ? buckets.wall : buckets.wallAlt;
        if (d.dx === 1) {
          quad(target, V(x1, 0, z0), V(x1, 0, z1), V(x1, WALL_HEIGHT, z1), V(x1, WALL_HEIGHT, z0), d.n, 0, 0, 2, 1.8);
        } else if (d.dx === -1) {
          quad(target, V(x0, 0, z1), V(x0, 0, z0), V(x0, WALL_HEIGHT, z0), V(x0, WALL_HEIGHT, z1), d.n, 0, 0, 2, 1.8);
        } else if (d.dz === 1) {
          quad(target, V(x1, 0, z1), V(x0, 0, z1), V(x0, WALL_HEIGHT, z1), V(x1, WALL_HEIGHT, z1), d.n, 0, 0, 2, 1.8);
        } else {
          quad(target, V(x0, 0, z0), V(x1, 0, z0), V(x1, WALL_HEIGHT, z0), V(x0, WALL_HEIGHT, z0), d.n, 0, 0, 2, 1.8);
        }

        if (hasDoor(gx, gy, dir)) {
          const inset = 0.05;
          const dw = 0.42;
          const dh = 2.1;
          if (d.dx === 1) {
            quad(buckets.door, V(x1 - inset, 0, z0 + dw * CELL), V(x1 - inset, 0, z1 - dw * CELL), V(x1 - inset, dh, z1 - dw * CELL), V(x1 - inset, dh, z0 + dw * CELL), new THREE.Vector3(-1, 0, 0));
          } else if (d.dx === -1) {
            quad(buckets.door, V(x0 + inset, 0, z1 - dw * CELL), V(x0 + inset, 0, z0 + dw * CELL), V(x0 + inset, dh, z0 + dw * CELL), V(x0 + inset, dh, z1 - dw * CELL), new THREE.Vector3(1, 0, 0));
          } else if (d.dz === 1) {
            quad(buckets.door, V(x1 - dw * CELL, 0, z1 - inset), V(x0 + dw * CELL, 0, z1 - inset), V(x0 + dw * CELL, dh, z1 - inset), V(x1 - dw * CELL, dh, z1 - inset), new THREE.Vector3(0, 0, -1));
          } else {
            quad(buckets.door, V(x0 + dw * CELL, 0, z0 + inset), V(x1 - dw * CELL, 0, z0 + inset), V(x1 - dw * CELL, dh, z0 + inset), V(x0 + dw * CELL, dh, z0 + inset), new THREE.Vector3(0, 0, 1));
          }
        }
      }

      if (isLightCell(gx, gy) || isRoomLightCell(gx, gy)) {
        const cxm = (x0 + x1) / 2;
        const czm = (z0 + z1) / 2;
        const half = 0.55;
        quad(
          buckets.light,
          V(cxm - half, WALL_HEIGHT - 0.03, czm + half),
          V(cxm + half, WALL_HEIGHT - 0.03, czm + half),
          V(cxm + half, WALL_HEIGHT - 0.03, czm - half),
          V(cxm - half, WALL_HEIGHT - 0.03, czm - half),
          new THREE.Vector3(0, -1, 0),
        );
        const roomLight = !isCorridor(gx, gy);
        const dead = hash(gx, gy, 17) < (roomLight ? 0.3 : 0.18);
        lights.push({
          position: new THREE.Vector3(cxm, WALL_HEIGHT - 0.35, czm),
          color: new THREE.Color().setHSL(roomLight ? 0.09 : 0.11, roomLight ? 0.24 : 0.16, 0.6),
          base: dead ? 0.0 : 0.78 + hash(gx, gy, 19) * 0.32,
          phase: hash(gx, gy, 23) * Math.PI * 2,
          rate: 0.4 + hash(gx, gy, 29) * 2.2,
          dead,
        });
      }

      if (isPuddle(gx, gy)) {
        const inset = 0.4 + hash(gx, gy, 61) * 0.7;
        quad(
          buckets.puddle,
          V(x0 + inset, 0.012, z1 - inset),
          V(x1 - inset, 0.012, z1 - inset),
          V(x1 - inset, 0.012, z0 + inset),
          V(x0 + inset, 0.012, z0 + inset),
          new THREE.Vector3(0, 1, 0),
        );
      }

      const kind = propKind(gx, gy);
      if (kind > 0) {
        const cxm = (x0 + x1) / 2;
        const czm = (z0 + z1) / 2;
        const jitter = (hash(gx, gy, 83) - 0.5) * 0.9;
        if (kind === 1) {
          box(buckets.trim, cxm + jitter, 0, czm + jitter, 0.55, 0.46, 0.55);
          box(buckets.trim, cxm + jitter, 0.46, czm + jitter - 0.2, 0.55, 0.5, 0.1);
        } else if (kind === 2) {
          box(buckets.trim, cxm + jitter, 0.72, czm + jitter, 1.7, 0.07, 0.85);
          box(buckets.trim, cxm + jitter - 0.75, 0, czm + jitter, 0.08, 0.72, 0.8);
          box(buckets.trim, cxm + jitter + 0.75, 0, czm + jitter, 0.08, 0.72, 0.8);
        } else {
          box(buckets.trim, cxm + jitter, 0, czm + jitter, 1.05, 1.75, 0.5);
        }
      }
    }
  }

  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  (Object.keys(buckets) as BucketName[]).forEach((name) => {
    const b = buckets[name];
    if (b.idx.length === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    geo.setIndex(b.idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, materials[name]);
    mesh.frustumCulled = true;
    group.add(mesh);
    geometries.push(geo);
  });

  return { group, key: chunkKey(cx, cy), cx, cy, lights, geometries };
}

export class World {
  readonly scene = new THREE.Scene();
  readonly chunks = new Map<string, Chunk>();
  readonly materials: WorldMaterials;
  private radius: number;

  constructor(materials: WorldMaterials, radius = 2) {
    this.materials = materials;
    this.radius = radius;
    this.scene.fog = null;
  }

  update(cameraPos: THREE.Vector3, budget = 2): void {
    const ccx = Math.floor(cameraPos.x / (CELL * CHUNK_CELLS));
    const ccy = Math.floor(cameraPos.z / (CELL * CHUNK_CELLS));
    const needed = new Set<string>();
    for (let dy = -this.radius; dy <= this.radius; dy++) {
      for (let dx = -this.radius; dx <= this.radius; dx++) {
        needed.add(chunkKey(ccx + dx, ccy + dy));
      }
    }

    let built = 0;
    for (const key of needed) {
      if (this.chunks.has(key)) continue;
      if (built >= budget) break;
      const [cx, cy] = key.split(',').map(Number);
      const chunk = buildChunk(cx, cy, this.materials);
      this.chunks.set(key, chunk);
      this.scene.add(chunk.group);
      built++;
    }

    for (const [key, chunk] of this.chunks) {
      if (needed.has(key)) continue;
      this.scene.remove(chunk.group);
      chunk.geometries.forEach((g) => g.dispose());
      this.chunks.delete(key);
    }
  }

  /** Every light within reach of the walker, nearest first. */
  nearbyLights(position: THREE.Vector3, max: number): LightSource[] {
    const all: { light: LightSource; d: number }[] = [];
    for (const chunk of this.chunks.values()) {
      for (const light of chunk.lights) {
        const d = light.position.distanceToSquared(position);
        if (d < 900) all.push({ light, d });
      }
    }
    all.sort((a, b) => a.d - b.d);
    return all.slice(0, max).map((entry) => entry.light);
  }

  isSolid(wx: number, wz: number): boolean {
    const gx = Math.floor(wx / CELL);
    const gy = Math.floor(wz / CELL);
    return !isFloor(gx, gy);
  }

  /** True when the walker's body fits at this spot. */
  canStand(wx: number, wz: number, radius: number): boolean {
    if (this.isSolid(wx, wz)) return false;
    return (
      !this.isSolid(wx + radius, wz) &&
      !this.isSolid(wx - radius, wz) &&
      !this.isSolid(wx, wz + radius) &&
      !this.isSolid(wx, wz - radius)
    );
  }

  /** Finds a walkable spawn point near the origin. */
  findSpawn(): THREE.Vector3 {
    for (let r = 0; r < 40; r++) {
      for (let a = 0; a < 12; a++) {
        const angle = (a / 12) * Math.PI * 2;
        const x = Math.cos(angle) * r * CELL * 0.5;
        const z = Math.sin(angle) * r * CELL * 0.5;
        if (this.canStand(x, z, 0.4)) return new THREE.Vector3(x, 0, z);
      }
    }
    return new THREE.Vector3(0, 0, 0);
  }
}
