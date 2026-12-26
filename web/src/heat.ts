import { VIEW_H, VIEW_W, type Meat } from "./meats";

/**
 * Heat-distribution estimate on a grid over the meat.
 *
 * Each grid cell's temperature is an inverse-distance-weighted average of the probe readings, where distance
 * is measured *through the meat* (shortest path inside the outline) rather than in a straight line, so heat
 * doesn't leak across the gap between, say, a drumstick and the breast.
 */
export const COLS = 160;
export const ROWS = 120;
export const CELL = VIEW_W / COLS;
const N = COLS * ROWS;
const POWER = 2;

export type Mask = Uint8Array;

export function buildMask(meat: Meat): Mask {
  const canvas = document.createElement("canvas");
  canvas.width = COLS;
  canvas.height = ROWS;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(COLS / VIEW_W, ROWS / VIEW_H);
  for (const p of meat.parts) ctx.fill(new Path2D(p.d));
  const px = ctx.getImageData(0, 0, COLS, ROWS).data;
  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) mask[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  return mask;
}

const cellOf = (x: number, y: number) => {
  const c = Math.min(COLS - 1, Math.max(0, Math.floor(x / CELL)));
  const r = Math.min(ROWS - 1, Math.max(0, Math.floor(y / CELL)));
  return r * COLS + c;
};

export const isInside = (mask: Mask, x: number, y: number) =>
  x >= 0 && y >= 0 && x < VIEW_W && y < VIEW_H && mask[cellOf(x, y)] === 1;

/** Shortest-path distance (in view units) from a point to every cell, travelling only through the meat. */
export function geodesic(mask: Mask, x: number, y: number): Float64Array {
  // Float64 on purpose: the heap holds doubles, and float32 rounding would make settled cells look stale.
  const dist = new Float64Array(N).fill(Infinity);
  const start = cellOf(x, y);
  if (!mask[start]) return dist;
  const heap = new MinHeap();
  dist[start] = 0;
  heap.push(start, 0);
  const diag = CELL * Math.SQRT2;
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]) continue;
    const r = Math.floor(i / COLS);
    const c = i % COLS;
    for (let dr = -1; dr <= 1; dr++) {
      const rr = r + dr;
      if (rr < 0 || rr >= ROWS) continue;
      for (let dc = -1; dc <= 1; dc++) {
        const cc = c + dc;
        if ((dr === 0 && dc === 0) || cc < 0 || cc >= COLS) continue;
        const j = rr * COLS + cc;
        if (!mask[j]) continue;
        const nd = d + (dr && dc ? diag : CELL);
        if (nd < dist[j]) {
          dist[j] = nd;
          heap.push(j, nd);
        }
      }
    }
  }
  return dist;
}

export interface Field {
  temp: Float32Array; // NaN outside the meat (before padding)
  near: Float32Array; // distance to the closest probe, for fading out guesses
}

export function interpolate(mask: Mask, dists: Float64Array[], values: number[]): Field {
  const temp = new Float32Array(N).fill(NaN);
  const near = new Float32Array(N).fill(Infinity);
  for (let i = 0; i < N; i++) {
    if (!mask[i]) continue;
    let num = 0;
    let den = 0;
    let exact: number | null = null;
    for (let k = 0; k < values.length; k++) {
      const d = dists[k][i];
      if (!Number.isFinite(d)) continue;
      if (d < near[i]) near[i] = d;
      if (d < 1e-6) exact = values[k];
      const w = 1 / Math.pow(d, POWER);
      num += w * values[k];
      den += w;
    }
    temp[i] = exact ?? (den ? num / den : NaN);
  }
  pad(temp, mask, 3);
  pad(near, mask, 3);
  return { temp, near };
}

/** Spread edge values a few cells outward so smooth upscaling doesn't blend the edge with transparency. */
function pad(a: Float32Array, mask: Mask, passes: number) {
  const has = new Uint8Array(N);
  for (let i = 0; i < N; i++) has[i] = mask[i] && Number.isFinite(a[i]) ? 1 : 0;
  for (let p = 0; p < passes; p++) {
    const add: [number, number][] = [];
    for (let i = 0; i < N; i++) {
      if (has[i]) continue;
      const r = Math.floor(i / COLS);
      const c = i % COLS;
      let sum = 0;
      let n = 0;
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const rr = r + dr;
        const cc = c + dc;
        if (rr < 0 || rr >= ROWS || cc < 0 || cc >= COLS) continue;
        const j = rr * COLS + cc;
        if (has[j]) {
          sum += a[j];
          n++;
        }
      }
      if (n) add.push([i, sum / n]);
    }
    for (const [i, v] of add) {
      a[i] = v;
      has[i] = 1;
    }
  }
}

export const sample = (field: Field, mask: Mask, x: number, y: number) =>
  isInside(mask, x, y) ? field.temp[cellOf(x, y)] : NaN;

export type Rgb = [number, number, number];

export function parseHex(hex: string): Rgb {
  const h = hex.trim().replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rampColor(ramp: Rgb[], t: number): Rgb {
  const x = Math.min(1, Math.max(0, t)) * (ramp.length - 1);
  const k = Math.min(ramp.length - 2, Math.floor(x));
  const f = x - k;
  return [0, 1, 2].map((c) => ramp[k][c] + (ramp[k + 1][c] - ramp[k][c]) * f) as Rgb;
}

// Past this distance from every probe the estimate is mostly guesswork, so it fades toward the meat color.
const FADE_FROM = 50;
const FADE_TO = 190;
const FADE_MIN = 0.35;

export function renderImage(field: Field, lo: number, hi: number, ramp: Rgb[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = COLS;
  canvas.height = ROWS;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(COLS, ROWS);
  const span = hi - lo || 1;
  for (let i = 0; i < N; i++) {
    const v = field.temp[i];
    if (!Number.isFinite(v)) continue;
    const [r, g, b] = rampColor(ramp, (v - lo) / span);
    const f = Math.min(1, Math.max(0, (field.near[i] - FADE_FROM) / (FADE_TO - FADE_FROM)));
    const s = f * f * (3 - 2 * f);
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = Math.round(255 * (1 - (1 - FADE_MIN) * s));
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

/** Marching squares: an SVG path tracing where the field crosses `level`. */
export function contour(field: Field, level: number): string {
  const t = field.temp;
  let d = "";
  const pt = (c: number, r: number) => [(c + 0.5) * CELL, (r + 0.5) * CELL];
  const lerp = (a: number, b: number) => (level - a) / (b - a || 1);
  for (let r = 0; r < ROWS - 1; r++) {
    for (let c = 0; c < COLS - 1; c++) {
      const tl = t[r * COLS + c];
      const tr = t[r * COLS + c + 1];
      const br = t[(r + 1) * COLS + c + 1];
      const bl = t[(r + 1) * COLS + c];
      if (!(Number.isFinite(tl) && Number.isFinite(tr) && Number.isFinite(br) && Number.isFinite(bl))) continue;
      const idx = (tl >= level ? 8 : 0) | (tr >= level ? 4 : 0) | (br >= level ? 2 : 0) | (bl >= level ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const [x0, y0] = pt(c, r);
      const [x1, y1] = pt(c + 1, r + 1);
      const top = [x0 + (x1 - x0) * lerp(tl, tr), y0];
      const right = [x1, y0 + (y1 - y0) * lerp(tr, br)];
      const bottom = [x0 + (x1 - x0) * lerp(bl, br), y1];
      const left = [x0, y0 + (y1 - y0) * lerp(tl, bl)];
      const segs: number[][][] = {
        1: [[left, bottom]],
        2: [[bottom, right]],
        3: [[left, right]],
        4: [[top, right]],
        5: [[left, top], [bottom, right]],
        6: [[top, bottom]],
        7: [[left, top]],
        8: [[left, top]],
        9: [[top, bottom]],
        10: [[left, bottom], [top, right]],
        11: [[top, right]],
        12: [[left, right]],
        13: [[bottom, right]],
        14: [[left, bottom]],
      }[idx]!;
      for (const [a, b] of segs) d += `M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}`;
    }
  }
  return d;
}

class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): [number, number] {
    const { ids, keys } = this;
    const top: [number, number] = [ids[0], keys[0]];
    const id = ids.pop()!;
    const key = keys.pop()!;
    if (ids.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        let mk = key;
        if (l < ids.length && keys[l] < mk) {
          m = l;
          mk = keys[l];
        }
        if (r < ids.length && keys[r] < mk) m = r;
        if (m === i) break;
        ids[i] = ids[m];
        keys[i] = keys[m];
        i = m;
      }
      ids[i] = id;
      keys[i] = key;
    }
    return top;
  }
}
