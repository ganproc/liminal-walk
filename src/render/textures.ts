import * as THREE from 'three';

type Paint = (ctx: CanvasRenderingContext2D, size: number, rnd: () => number) => void;

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTexture(size: number, seed: number, paint: Paint): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  ctx.imageSmoothingEnabled = false;
  paint(ctx, size, mulberry(seed));
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 1;
  return tex;
}

function speckle(ctx: CanvasRenderingContext2D, size: number, rnd: () => number, amount: number, alpha: number) {
  for (let i = 0; i < amount; i++) {
    const x = Math.floor(rnd() * size);
    const y = Math.floor(rnd() * size);
    const v = Math.floor(rnd() * 60) - 30;
    ctx.fillStyle = `rgba(${128 + v},${124 + v},${112 + v},${alpha})`;
    ctx.fillRect(x, y, 1, 1);
  }
}

export interface SurfaceSet {
  wall: THREE.Texture;
  wallAlt: THREE.Texture;
  floor: THREE.Texture;
  ceiling: THREE.Texture;
  door: THREE.Texture;
  trim: THREE.Texture;
  light: THREE.Texture;
  puddle: THREE.Texture;
}

export function buildSurfaces(): SurfaceSet {
  const wall = makeTexture(64, 11, (ctx, size, rnd) => {
    ctx.fillStyle = '#6f6a5b';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += 8) {
      ctx.fillStyle = 'rgba(44,40,32,0.55)';
      ctx.fillRect(x, 0, 2, size);
      ctx.fillStyle = 'rgba(132,124,104,0.22)';
      ctx.fillRect(x + 3, 0, 1, size);
    }
    for (let x = 0; x < size; x += 16) {
      ctx.fillStyle = 'rgba(28,25,20,0.35)';
      ctx.fillRect(x, 0, 1, size);
    }
    for (let y = 0; y < size; y += 16) {
      ctx.fillStyle = 'rgba(96,90,76,0.28)';
      ctx.fillRect(0, y, size, 1);
    }
    for (let i = 0; i < 7; i++) {
      const cx = rnd() * size;
      const cy = rnd() * size;
      const r = 4 + rnd() * 14;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, 'rgba(74,66,50,0.20)');
      grad.addColorStop(1, 'rgba(74,66,50,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    speckle(ctx, size, rnd, 700, 0.16);
  });

  const wallAlt = makeTexture(64, 29, (ctx, size, rnd) => {
    ctx.fillStyle = '#63614f';
    ctx.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 4) {
      const v = Math.floor(rnd() * 16);
      ctx.fillStyle = `rgba(${104 + v},${100 + v},${88 + v},0.5)`;
      ctx.fillRect(0, y, size, 2);
      ctx.fillStyle = 'rgba(30,28,22,0.4)';
      ctx.fillRect(0, y + 3, size, 1);
    }
    speckle(ctx, size, rnd, 900, 0.2);
  });

  const floor = makeTexture(64, 47, (ctx, size, rnd) => {
    ctx.fillStyle = '#2f2b26';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 2600; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      const v = Math.floor(rnd() * 34);
      ctx.fillStyle = `rgba(${58 + v},${52 + v},${44 + v},0.5)`;
      ctx.fillRect(x, y, 1, 1);
    }
    for (let i = 0; i < 40; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      ctx.fillStyle = 'rgba(24,22,19,0.6)';
      ctx.fillRect(x, y, 1 + Math.floor(rnd() * 3), 1);
    }
    ctx.fillStyle = 'rgba(18,17,15,0.5)';
    ctx.fillRect(0, 0, size, 1);
    ctx.fillRect(0, size / 2, size, 1);
  });

  const ceiling = makeTexture(64, 73, (ctx, size, rnd) => {
    ctx.fillStyle = '#7c786d';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(70,68,62,0.85)';
    ctx.fillRect(0, 0, size, 1);
    ctx.fillRect(0, 0, 1, size);
    ctx.fillRect(0, size / 2, size, 1);
    ctx.fillRect(size / 2, 0, 1, size);
    for (let i = 0; i < 5; i++) {
      const cx = rnd() * size;
      const cy = rnd() * size;
      const r = 3 + rnd() * 10;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, 'rgba(88,78,58,0.3)');
      grad.addColorStop(1, 'rgba(88,78,58,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    speckle(ctx, size, rnd, 500, 0.14);
  });

  const door = makeTexture(64, 91, (ctx, size, rnd) => {
    ctx.fillStyle = '#4a3a2c';
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(28,21,16,0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(6.5, 3.5, size - 13, size - 7);
    ctx.strokeRect(12.5, 10.5, size - 25, size - 34);
    ctx.strokeRect(12.5, size - 20.5, size - 25, 14);
    for (let i = 0; i < 400; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      ctx.fillStyle = `rgba(${70 + Math.floor(rnd() * 22)},${54 + Math.floor(rnd() * 16)},${40 + Math.floor(rnd() * 12)},0.35)`;
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.fillStyle = '#b8a583';
    ctx.fillRect(size - 16, size / 2 - 1, 3, 3);
  });

  const trim = makeTexture(32, 113, (ctx, size, rnd) => {
    ctx.fillStyle = '#5c564a';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 260; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      const v = Math.floor(rnd() * 26);
      ctx.fillStyle = `rgba(${86 + v},${80 + v},${68 + v},0.4)`;
      ctx.fillRect(x, y, 1, 1);
    }
  });

  const light = makeTexture(32, 131, (ctx, size, rnd) => {
    ctx.fillStyle = '#d8d2c0';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(120,118,104,0.5)';
    ctx.fillRect(0, 0, size, 2);
    ctx.fillRect(0, size - 2, size, 2);
    for (let i = 0; i < 90; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      ctx.fillStyle = `rgba(150,146,128,${0.1 + rnd() * 0.3})`;
      ctx.fillRect(x, y, 1, 1);
    }
  });

  const puddle = makeTexture(32, 149, (ctx, size, rnd) => {
    ctx.fillStyle = '#14171b';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 120; i++) {
      const x = Math.floor(rnd() * size);
      const y = Math.floor(rnd() * size);
      ctx.fillStyle = `rgba(${30 + Math.floor(rnd() * 26)},${34 + Math.floor(rnd() * 26)},${40 + Math.floor(rnd() * 26)},0.4)`;
      ctx.fillRect(x, y, 1, 1);
    }
  });

  return { wall, wallAlt, floor, ceiling, door, trim, light, puddle };
}
