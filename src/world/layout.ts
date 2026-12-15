/**
 * The floor plan of the building, expressed as pure functions of the cell
 * coordinates so any part of it can be regenerated at any time.
 */

export const CELL = 3.0;
export const CHUNK_CELLS = 8;
export const WALL_HEIGHT = 2.75;

export function hash(x: number, y: number, seed = 1): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function isCorridor(gx: number, gy: number): boolean {
  return gx % 4 === 0 || gy % 4 === 0;
}

/** 0 closed, 1 open hall, 2 alcove, 3 hall with a central pier, 4 closed with a door. */
export function roomVariant(rx: number, ry: number): number {
  const r = hash(rx, ry, 7);
  if (r < 0.24) return 0;
  if (r < 0.58) return 1;
  if (r < 0.74) return 2;
  if (r < 0.9) return 3;
  return 4;
}

export function roomOf(gx: number, gy: number): { rx: number; ry: number; ix: number; iy: number } {
  const rx = Math.floor(gx / 4);
  const ry = Math.floor(gy / 4);
  return { rx, ry, ix: gx - rx * 4, iy: gy - ry * 4 };
}

export function isPier(gx: number, gy: number): boolean {
  if (isCorridor(gx, gy)) return false;
  const { rx, ry, ix, iy } = roomOf(gx, gy);
  if (roomVariant(rx, ry) !== 3) return false;
  return ix === 2 && iy === 2;
}

export function isFloor(gx: number, gy: number): boolean {
  if (isCorridor(gx, gy)) return true;
  const { rx, ry, ix, iy } = roomOf(gx, gy);
  const variant = roomVariant(rx, ry);
  if (variant === 0 || variant === 4) return false;
  if (variant === 2) {
    const side = Math.floor(hash(rx, ry, 13) * 4);
    if (side === 0) return iy === 1;
    if (side === 1) return iy === 3;
    if (side === 2) return ix === 1;
    return ix === 3;
  }
  return !isPier(gx, gy);
}

export function isLightCell(gx: number, gy: number): boolean {
  if (!isFloor(gx, gy)) return false;
  if (isCorridor(gx, gy)) {
    if (gx % 4 === 0 && gy % 2 === 0) return true;
    if (gy % 4 === 0 && gx % 2 === 0) return true;
  }
  return false;
}

/** One fixture over the middle of the larger halls, so rooms are not pitch black. */
export function isRoomLightCell(gx: number, gy: number): boolean {
  if (isCorridor(gx, gy) || !isFloor(gx, gy)) return false;
  const { rx, ry, ix, iy } = roomOf(gx, gy);
  const variant = roomVariant(rx, ry);
  if (variant !== 1 && variant !== 3) return false;
  return ix === 2 && iy === 2;
}

export function hasDoor(gx: number, gy: number, dir: number): boolean {
  if (!isFloor(gx, gy)) return false;
  const nx = gx + [1, -1, 0, 0][dir];
  const ny = gy + [0, 0, 1, -1][dir];
  if (isFloor(nx, ny)) return false;
  if (!isCorridor(gx, gy)) return false;
  return hash(gx * 4 + dir, gy * 7 + dir, 31) < 0.16;
}

export function isPuddle(gx: number, gy: number): boolean {
  return isFloor(gx, gy) && hash(gx, gy, 53) < 0.05;
}

export function propKind(gx: number, gy: number): number {
  if (!isFloor(gx, gy) || isCorridor(gx, gy)) return 0;
  const { rx, ry } = roomOf(gx, gy);
  const variant = roomVariant(rx, ry);
  if (variant !== 1 && variant !== 3) return 0;
  const r = hash(gx, gy, 71);
  if (r < 0.035) return 1;
  if (r < 0.06) return 2;
  if (r < 0.08) return 3;
  return 0;
}

export function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}
