/**
 * The landing page's picture, painted in code on the card art's own pixel grid: two worlds face each other across a
 * valley, Base's stacked blue blocks on the left and Robinhood Chain's overgrown green ones on the right. A stream falls
 * from each, steps down its terraces and meets the other in the middle. Seen from afar it is the Forkfall mark.
 *
 * `sceneLayout` decides where things stand (the page puts the four Legendaries on the terraces), `paintScene` draws the
 * still picture once, and `drawWater` moves the streams, a few hundred pixels a frame.
 */

/** All coordinates are art pixels; one art pixel is `scale` CSS pixels. */
export interface Terrace { x0: number; x1: number; y: number }
export interface SceneLayout {
  w: number; h: number;
  /** Per side, outermost first; x runs left to right on both sides. */
  terraces: [Terrace[], Terrace[]];
  /** Width of a falling stream, and where the outer one comes in. */
  stream: number; top: [number, number];
  /** Where the four characters stand: left edge and feet line of a 32 px sprite. */
  spots: { x: number; y: number }[];
  /** The words' part of the sky, kept free of stars: half its width around the middle, and its bottom. */
  quiet: { half: number; bottom: number };
}
/** Rows of water at the bottom of the picture, where the two streams end up. */
const POOL = 7;

export const SPRITE = 32;
/** The sprites leave this many empty rows under their feet. */
const FOOT = 3;

/** CSS pixels per art pixel: whole numbers only, so every pixel of the picture is the same size. */
export const sceneScale = (width: number) => (width < 700 ? 3 : width < 1100 ? 4 : width < 1800 ? 5 : width < 2400 ? 6 : 8);

/**
 * `tall`: a phone's picture, with the text above it. The terraces start below `textBottom` (art px); on wide screens the
 * text sits in the valley instead.
 */
export function sceneLayout(w: number, h: number, tall: boolean, textBottom = 0): SceneLayout {
  const cx = Math.round(w / 2);
  if (tall) {
    const s = 6, a = textBottom + SPRITE + 2, b = Math.min(h - POOL - 12, a + 30);
    const left = [{ x0: 0, x1: Math.min(35, cx - 30), y: a }, { x0: Math.min(35, cx - 30), x1: cx - 4, y: b }];
    return {
      w, h, stream: s, top: [1, w - 1 - s],
      terraces: [left, mirror(left, w)],
      spots: [{ x: left[0].x1 - SPRITE, y: a }, { x: left[1].x1 - SPRITE - 1, y: b }, { x: w - left[1].x1 + 1, y: b }, { x: w - left[0].x1, y: a }],
      quiet: { half: cx, bottom: textBottom + 2 },
    };
  }
  const s = 12;
  const in1 = Math.max(SPRITE + 4, Math.round(w * 0.15));
  const a = Math.round(h * 0.61), b = Math.round(h * 0.77), c = Math.round(h * 0.87);
  const left = [
    { x0: 0, x1: in1 + s + 4, y: a },
    { x0: in1 + s + 4, x1: Math.min(cx - 22, in1 + s + 4 + 46), y: b },
    { x0: Math.min(cx - 22, in1 + s + 4 + 46), x1: cx - 7, y: c },
  ];
  // The right side sits a little higher: two worlds, not one mirrored.
  const right = mirror(left, w).map((t, i) => ({ ...t, y: t.y - [4, 3, 0][i] }));
  return {
    w, h, stream: s, top: [in1, w - in1 - s],
    terraces: [left, right],
    spots: [
      { x: in1 - SPRITE - 1, y: left[0].y }, { x: left[1].x1 - SPRITE - 1, y: left[1].y },
      { x: right[1].x0 + 1, y: right[1].y }, { x: w - in1 + 1, y: right[0].y },
    ],
    quiet: { half: Math.round(w * 0.22), bottom: textBottom + 2 },
  };
}
const mirror = (ts: Terrace[], w: number): Terrace[] => ts.map((t) => ({ x0: w - t.x1, x1: w - t.x0, y: t.y }));
export const footOffset = SPRITE - FOOT;

// ─── Paint ───────────────────────────────────────────────────────────────────
/** A colour as canvas pixels hold it: ABGR in one 32-bit number (every browser runs little-endian). */
const hex = (s: string): number => (0xff000000 | (parseInt(s.slice(5, 7), 16) << 16) | (parseInt(s.slice(3, 5), 16) << 8) | parseInt(s.slice(1, 3), 16)) >>> 0;
const ramp = (...xs: string[]) => xs.map(hex);

const SKY = [ramp('#070a17', '#0a1026', '#0d1838', '#112552', '#17387a', '#2257a8'), ramp('#070b12', '#0a1519', '#0d221f', '#113427', '#184b30', '#28703a')];
const FAR = [ramp('#0b1533', '#0f1e46'), ramp('#0a1d1a', '#0e2922')];
const WINDOW = [ramp('#1f4b94', '#4fb4f0'), ramp('#2c6b39', '#b9e84a')];
const ROCK = [ramp('#0b1330', '#13214a', '#1a2e63', '#233e80', '#3560b4'), ramp('#0a1a14', '#11291d', '#183a26', '#1f4d2e', '#33753b')];
const EDGE = [ramp('#8fd3ff', '#4a8fe0'), ramp('#b7ec4e', '#5fae33')];
const WATER = [ramp('#1c49c2', '#2f78ee', '#4fb8f8', '#d5efff'), ramp('#178a43', '#35bb45', '#96dd3b', '#f0fccb')];

const STAR = ramp('#d6e8ff', '#586c9c');
const POOL_BED = [ramp('#0f2a78', '#173fa4'), ramp('#0d4a26', '#136235')];

const FOAM = hex('#ffffff');
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const dither = (x: number, y: number) => BAYER[(y & 3) * 4 + (x & 3)];
/** A steady 0..1 for a pair of whole numbers. */
export function noise(a: number, b: number): number {
  let n = Math.imul(a + 71, 374761393) ^ Math.imul(b + 13, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Paints the still picture into `px`, one number per art pixel. */
export function paintScene(l: SceneLayout, px: Uint32Array) {
  const { w, h } = l;
  const put = (x: number, y: number, c: number) => { if (x >= 0 && y >= 0 && x < w && y < h) px[(y | 0) * w + (x | 0)] = c; };
  const cx = w / 2, meet = l.terraces[0].at(-1)!.y;
  const sideAt = (x: number, y: number) => {
    const t = (x - cx) / (w * 0.09) + 0.5; // the two skies mix only around the middle
    return t > dither(x, y) ? 1 : 0;
  };

  // Sky: dark behind the words, lit from below where the streams meet.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / (w * 0.42), dy = (y - meet) / (h * 0.46);
      const v = (y / h) * 1.9 + 3.6 * Math.exp(-(dx * dx + dy * dy) * 1.7);
      const ramps = SKY[sideAt(x, y)];
      put(x, y, ramps[Math.min(ramps.length - 1, Math.floor(v + 0.5 + (dither(x, y) - 0.5) * 0.7))]);
    }
  }
  // Stars, fewer towards the light.
  for (let i = 0; i < (w * h) / 260; i++) {
    const x = Math.floor(noise(i, 1) * w), y = Math.floor(noise(i, 2) ** 1.4 * h * 0.62);
    if (y < l.quiet.bottom && Math.abs(x - cx) < l.quiet.half) continue;
    put(x, y, STAR[noise(i, 3) > 0.75 ? 0 : 1]);
  }

  // Far away: server towers on the left, wooded hills on the right.
  const horizon = meet, rise = meet - l.terraces[0][0].y - Math.round(h * 0.2);
  const reach = Math.round(w * 0.47);
  for (let layer = 0; layer < 2; layer++) {
    for (let x = 0, i = 0; x < reach; i++) {
      const tw = 5 + Math.floor(noise(i, 40 + layer) * 8);
      const near = 1 - x / reach;
      const th = Math.round(h * (0.06 + 0.3 * near ** 1.3) * (0.45 + noise(i, 50 + layer) * 0.75) * (layer ? 0.72 : 1)) + rise;
      for (let dx = 0; dx < tw - 1; dx++) {
        for (let y = horizon - th; y < horizon; y++) {
          put(x + dx, y, FAR[0][layer]);
          if (dx > 0 && dx < tw - 2 && dx % 2 === 1 && (horizon - y) % 3 === 1 && noise(x + dx, y) > 0.72) put(x + dx, y, WINDOW[0][noise(y, x + dx) > 0.86 ? 1 : 0]);
        }
      }
      if (noise(i, 60) > 0.6) for (let y = 1; y < 5; y++) put(x + (tw >> 1), horizon - th - y, FAR[0][layer]);
      x += tw;
    }
    for (let x = 0; x < reach; x++) {
      const near = 1 - x / reach, X = w - 1 - x;
      let th = rise + h * (0.05 + 0.24 * near) * (layer ? 0.7 : 1) + Math.sin(x / (9 + layer * 5) + layer) * 3 + Math.sin(x / 23) * 4;
      const tree = (x + layer * 3) % 7, tall = 5 + Math.floor(noise(Math.floor((x + layer * 3) / 7), 70 + layer) * 9);
      th += Math.max(0, tall - Math.abs(tree - 3) * 3);
      for (let y = Math.round(horizon - th); y < horizon; y++) put(X, y, FAR[1][layer]);
      if (noise(x, 80 + layer) > 0.93) put(X, Math.round(horizon - th * noise(x, 81)), WINDOW[1][noise(x, 82) > 0.6 ? 1 : 0]);
    }
  }

  // Terraces, farthest first so the nearer (lower) ones stand in front.
  for (const side of [0, 1] as const) {
    for (const t of l.terraces[side]) {
      for (let x = Math.max(0, t.x0); x < Math.min(w, t.x1); x++) {
        for (let y = t.y; y < h; y++) {
          const row = Math.floor((y - t.y) / 8), shift = row & 1 ? 4 : 0;
          const u = (((x + shift) % 8) + 8) % 8, v = (y - t.y) % 8;
          const col = Math.floor((x + shift) / 8);
          const n = noise(col + side * 97, row + t.y);
          let s = 3.1 - row * 0.32 + (n - 0.5) * 1.5;
          if (v === 0 || u === 0) s += 0.9;
          if (v === 7 || u === 7) s -= 1.3;
          // The outer edge turns away from the light in the middle.
          s -= Math.abs(x - cx) / w * 1.1;
          put(x, y, ROCK[side][Math.max(0, Math.min(4, Math.floor(s + dither(x, y) * 0.8)))]);
          // Left: small status lights in the blocks. Right: moss.
          if (side === 0 && n > 0.8 && v === 3 && (u === 3 || u === 4)) put(x, y, WINDOW[0][n > 0.92 ? 1 : 0]);
          if (side === 1 && n > 0.62 && v < 3 && noise(x, y) > 0.45) put(x, y, ROCK[1][4]);
        }
        put(x, t.y, EDGE[side][0]);
        put(x, t.y + 1, EDGE[side][1]);
        if (side === 1) {
          if (noise(x, t.y) > 0.45) put(x, t.y - 1, EDGE[1][noise(x, 9) > 0.5 ? 0 : 1]);
          if (noise(x, t.y) > 0.86) put(x, t.y - 2, EDGE[1][0]);
          const vine = noise(x, 31) > 0.84 ? 3 + Math.floor(noise(x, 32) * 11) : 0;
          for (let y = 2; y < vine; y++) put(x + (y % 5 === 4 ? 1 : 0), t.y + y, EDGE[1][y === vine - 1 ? 0 : 1]);
        }
      }
    }
  }
  // The pool's bed; drawWater keeps its surface moving.
  for (let y = h - POOL; y < h; y++) for (let x = 0; x < w; x++) put(x, y, POOL_BED[sideAt(x, y)][y - (h - POOL) > 3 ? 0 : 1]);
  // Each character's shadow on the ground it stands on.
  l.spots.forEach((s, i) => { for (let x = 6; x < SPRITE - 6; x++) for (let y = 0; y < 2; y++) put(s.x + x, s.y + y, ROCK[i < 2 ? 0 : 1][y ? 2 : 1]); });
}

/** One frame of the falling water into `px`, `t` in frames (about 14 a second); everything else stays transparent. */
export function drawWater(l: SceneLayout, t: number, px: Uint32Array) {
  const { w, h, stream: s } = l;
  px.fill(0);
  const put = (x: number, y: number, c: number) => { if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = c; };
  const fall = (side: 0 | 1, x0: number, width: number, y0: number, y1: number) => {
    const c = WATER[side];
    for (let i = 0; i < width; i++) {
      const x = x0 + i, edge = i === 0 || i === width - 1;
      const speed = 2 + (noise(x, 5) > 0.5 ? 1 : 0);
      for (let y = y0; y < y1; y++) {
        const k = edge ? 0 : noise(x, Math.floor((y - t * speed) / 5));
        put(x, y, c[k > 0.86 ? 3 : k > 0.55 ? 2 : k > 0.2 ? 1 : 0]);
      }
    }
    // Spray where it lands.
    for (let i = 0; i < width * 0.9; i++) {
      const r = noise(i + x0, t >> 1), q = noise(i + x0, (t >> 1) + 500);
      put(x0 - 2 + Math.floor(r * (width + 4)), y1 - 1 - Math.floor(q * q * 6), c[r > 0.4 ? 3 : 2]);
    }
  };
  /** Shallow water running along a terrace, towards the middle. */
  const run = (side: 0 | 1, x0: number, x1: number, y: number) => {
    const dir = side === 0 ? -1 : 1;
    for (let x = x0; x < x1; x++) {
      for (let d = 0; d < 2; d++) {
        const k = noise(Math.floor((x + dir * t * 1.5) / 4), y + d);
        put(x, y + d, WATER[side][k > 0.8 ? 3 : k > 0.4 ? 2 : 1]);
      }
    }
  };
  for (const side of [0, 1] as const) {
    const ts = l.terraces[side];
    fall(side, l.top[side], s, 0, ts[0].y);
    ts.forEach((ter, i) => {
      // From where the water lands to the inner edge.
      if (side === 0) run(0, i === 0 ? l.top[0] : ter.x0, ter.x1, ter.y);
      else run(1, ter.x0, i === 0 ? l.top[1] + s : ter.x1, ter.y);
      const next = ts[i + 1];
      const wide = Math.max(3, Math.round(s * 0.6));
      if (next) fall(side, side === 0 ? ter.x1 : ter.x0 - wide, wide, ter.y, next.y);
    });
  }
  // Where they meet: one stream, half and half, into the pool.
  const a = l.terraces[0].at(-1)!, b = l.terraces[1].at(-1)!;
  const mid = Math.round(w / 2), pool = h - POOL;
  fall(0, a.x1, mid - a.x1, a.y, pool + 1);
  fall(1, mid, b.x0 - mid, b.y, pool + 1);
  // The pool: its surface line, and glints that drift outwards from where the stream lands.
  for (let x = 0; x < w; x++) {
    const side = x < mid ? 0 : 1, out = Math.abs(x - mid);
    const k = noise(Math.floor((out - t * 0.8) / 5), side + 3);
    put(x, pool, WATER[side][out < 9 || k > 0.75 ? 3 : k > 0.35 ? 2 : 1]);
    for (let d = 2; d < POOL; d += 2) {
      const q = noise(Math.floor((out - t * (0.6 - d * 0.06)) / (4 + d)), d * 7 + side);
      if (q > 0.72) put(x, pool + d, WATER[side][q > 0.93 ? 2 : 1]);
    }
  }
  for (let i = 0; i < 16; i++) {
    const r = noise(i, (t >> 1) + 90), q = noise(i, (t >> 1) + 190);
    put(mid - 6 + Math.floor(r * 12), a.y - 2 - Math.floor(q * q * 14), FOAM);
  }
  // Loose blocks ride the outer falls.
  for (const side of [0, 1] as const) {
    for (let i = 0; i < 4; i++) {
      const span = l.terraces[side][0].y + 12;
      const y = (Math.floor((i * span) / 4 + t * 2.5 + noise(i, side) * 20) % span) - 6;
      if (y > l.terraces[side][0].y - 5) continue;
      const x = l.top[side] + 1 + Math.floor(noise(i, 7 + side) * Math.max(1, s - 5));
      for (let k = 0; k < 9; k++) put(x + (k % 3), y + Math.floor(k / 3), WATER[side][k % 3 && k > 2 ? 2 : 3]);
    }
  }
}
