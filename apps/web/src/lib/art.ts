import type { Faction } from '@forkfall/engine';
import type { CSSProperties } from 'react';
import atlas from 'virtual:forkfall-sprites';

/** Avatar palettes per race (card art lives in @forkfall/art). */
const PALETTES: Record<Faction, string[]> = {
  agents: ['#0b3a44', '#22d3ee', '#a5f3fc', '#cbd5e1'],
  prophets: ['#1e1b4b', '#6d5dfc', '#f5c451', '#c7c2ff'],
  brokers: ['#052e1a', '#16a34a', '#c9a24a', '#bbf7d0'],
  degens: ['#3b0a2a', '#ff4fa8', '#b6f23c', '#ffffff'],
  neutral: ['#1f2430', '#8390a8', '#cfd6e4', '#5d6679'],
};

// The atlas image and grid, plus the screen's device pixel ratio for integer-pixel sprite sizes (game.css .gc-sprite).
if (typeof document !== 'undefined') {
  const root = document.documentElement.style;
  root.setProperty('--atlas-url', `url("${atlas.url}")`);
  root.setProperty('--atlas-cols', String(atlas.cols));
  root.setProperty('--atlas-cell', String(atlas.cell));
  root.setProperty('--atlas-pad', String(atlas.pad));
  const dppx = () => {
    root.setProperty('--dppx', String(window.devicePixelRatio || 1));
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener('change', dppx, { once: true });
  };
  dppx();
}

/** Generated Poncho artwork as separate WebP files (fetched only when a Poncho card is on screen). */
const PONCHO_WEB: Record<number, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>('../assets/poncho/*.webp', { eager: true, query: '?url', import: 'default' }))
    .map(([path, url]) => [Number(/(\d+)\.webp$/.exec(path)![1]), url]),
);

/**
 * Card art comes from the build-time sprite atlas (one decoded PNG for the whole set, drawn by the generator the
 * on-chain metadata uses), or from a WebP file for the Poncho set. No sprite is generated in the browser.
 */
const cellOf = (cardId: number): { ax: number; ay: number } => {
  const i = atlas.index[cardId] ?? 0;
  return { ax: i % atlas.cols, ay: Math.floor(i / atlas.cols) };
};
export const ponchoArt = (cardId: number): string | undefined => PONCHO_WEB[cardId];

/** For GameCard's `.gc-sprite` (game.css), which sizes the sprite in whole device pixels. */
export function spriteCell(cardId: number): CSSProperties {
  const { ax, ay } = cellOf(cardId);
  return { ['--ax' as string]: ax, ['--ay' as string]: ay };
}

const SPRITE = 32;
/** An empty picture with a sprite's proportions: the art is painted behind it. */
const EMPTY = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${SPRITE} ${SPRITE}'/%3E`;

/**
 * Props for an `<img>` showing a card's art at whatever size its styles give it: `<img {...sprite(8)} alt="" />`. The art
 * is a background, which runs under padding: give a tile its margin with a border in the tile's colour.
 */
export function sprite(cardId: number, style?: CSSProperties): { src: string; style?: CSSProperties } {
  const poncho = PONCHO_WEB[cardId];
  if (poncho) return { src: poncho, style };
  const { ax, ay } = cellOf(cardId);
  const w = atlas.cols * atlas.cell, h = atlas.rows * atlas.cell;
  // Percentages: of the image itself for the size, of the leftover space (image minus one sprite) for the position.
  const at = (cell: number, size: number) => `${((cell * atlas.cell + atlas.pad) / (size - SPRITE)) * 100}%`;
  return {
    src: EMPTY,
    style: { backgroundImage: 'var(--atlas-url)', backgroundRepeat: 'no-repeat', backgroundSize: `${(w / SPRITE) * 100}% ${(h / SPRITE) * 100}%`, backgroundPosition: `${at(ax, w)} ${at(ay, h)}`, imageRendering: 'pixelated', ...style },
  };
}

function rng(seed: number) {
  let s = seed * 2654435761 >>> 0;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

/** Deterministic pixel avatar for a wallet address (race palette picked from the address). */
export function avatarSvg(address: string): string {
  const key = `a:${address.toLowerCase()}`;
  const hit = avatarCache.get(key);
  if (hit) return hit;
  const seed = parseInt(address.slice(2, 10), 16) || 1;
  const factions: Faction[] = ['agents', 'prophets', 'brokers', 'degens'];
  const pal = PALETTES[factions[seed % 4]];
  const N = 10;
  const r = rng(seed);
  const cells: string[] = [`<rect width="${N}" height="${N}" fill="${pal[0]}"/>`];
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N / 2; x++) {
      if (r() < 0.55) {
        const fill = pal[1 + Math.floor(r() * 3)];
        cells.push(`<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${fill}"/><rect x="${N - 1 - x}" y="${y}" width="1.02" height="1.02" fill="${fill}"/>`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges">${cells.join('')}</svg>`;
  const url = `data:image/svg+xml;base64,${btoa(svg)}`;
  avatarCache.set(key, url);
  return url;
}
const avatarCache = new Map<string, string>();

/** Pixel "fork" mark: one stem splitting into a Base (blue) prong and a Robinhood Chain (green) prong. */
export const LOGO_MARK = (() => {
  const px = [
    // [x, y, color]
    ...[2, 3, 4].flatMap((y) => [[2, y, '#38bdf8'], [7, y, '#a3e635']]),
    [2, 5, '#3b82f6'], [3, 6, '#3b82f6'], [7, 5, '#22c55e'], [6, 6, '#22c55e'],
    [4, 7, '#cfe3ff'], [5, 7, '#d9ffc2'], [4, 8, '#ffffff'], [5, 8, '#ffffff'], [4, 9, '#e6e9f2'], [5, 9, '#e6e9f2'],
  ] as [number, number, string][];
  const rects = px.map(([x, y, c]) => `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${c}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 1 10 10" shape-rendering="crispEdges">${rects}</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
})();
