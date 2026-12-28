/**
 * Makes the daily puzzles: `pnpm puzzles` rewrites src/puzzles.data.ts. Boards are drawn at random and kept when the
 * solver proves them winnable, no card in hand is wasted (weekends may carry one decoy), and random play wins about as
 * often as that weekday should allow. Same seed, same puzzles.
 */
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  applyAction, card, greedyBot, legalActions, mostDamage, puzzleState, puzzleWon, RACES, randWord, solve, type GameState, type Puzzle, type Race,
} from '../src/index.ts';

const SEED = '0x' + 'f0'.repeat(32) as `0x${string}`;
const WEEKS = 26;
/** Per weekday: how often random play may win (from, to), how many moves the shortest win takes, decoys in hand. */
const LEVELS = [
  { luck: [0.08, 0.3], moves: [2, 3], decoys: 0 },
  { luck: [0.04, 0.12], moves: [3, 4], decoys: 0 },
  { luck: [0.015, 0.06], moves: [3, 6], decoys: 0 },
  { luck: [0.006, 0.03], moves: [4, 6], decoys: 0 },
  { luck: [0.002, 0.015], moves: [4, 7], decoys: 0 },
  { luck: [0.0005, 0.008], moves: [4, 8], decoys: 1 },
  { luck: [0, 0.003], moves: [5, 9], decoys: 1 },
] as const;
/** Positions the solver may visit: the page solves a puzzle in the browser when someone asks for a hint. */
const MAX_POSITIONS = 800;
const PLAYOUTS = 2000;

// Only cards whose effect this turn is certain: nothing random, no draws, nothing that waits for a later turn.
const UNITS: Record<Race | 'neutral', number[]> = {
  agents: [1, 58, 63, 77, 65, 69], prophets: [86], brokers: [105, 129], degens: [25, 26, 135, 138, 144, 145, 147],
  neutral: [37, 38, 46],
};
const ACTIONS: Record<Race | 'neutral', number[]> = {
  agents: [60, 61, 73, 75], prophets: [54, 95, 99], brokers: [22, 107, 114, 121, 123], degens: [29, 133, 136, 143, 29, 133],
  neutral: [36, 39],
};
const BODIES: Record<Race | 'neutral', number[]> = {
  agents: [1, 58, 63, 66, 68, 78, 1000, 1000], prophets: [10, 86, 88, 91, 92, 53], brokers: [17, 105, 108, 111, 113, 125],
  degens: [25, 25, 26, 135, 138, 145, 147], neutral: [34, 37, 38, 41, 43],
};
const GUARDS: Record<Race | 'neutral', number[]> = {
  agents: [64, 67, 71], prophets: [89, 12, 98, 52], brokers: [18, 106, 109, 112, 122], degens: [137, 140], neutral: [33, 44, 40],
};

let n = 0;
const pick = <T,>(xs: readonly T[]): T => xs[randWord(SEED, n++) % xs.length];
const between = (a: number, b: number) => a + (randWord(SEED, n++) % (b - a + 1));
const own = (t: Record<Race | 'neutral', number[]>, r: Race) => [...t[r], ...t[r], ...t.neutral];

function candidate(level: number, race: Race): Puzzle {
  const foe = pick(RACES.filter((r) => r !== race));
  const hand = Array.from({ length: between(level < 2 ? 1 : 2, level < 2 ? 2 : level < 5 ? 3 : 4) }, () => pick([...own(ACTIONS, race), ...own(ACTIONS, race), ...own(UNITS, race)]));
  const mine = Array.from({ length: between(level < 2 ? 2 : 2, level < 3 ? 3 : 4) }, () => pick([...own(BODIES, race), ...own(BODIES, race), ...own(GUARDS, race)]));
  const theirs = [pick(own(GUARDS, foe)), ...Array.from({ length: between(0, level < 2 ? 1 : 2) }, () => pick([...own(BODIES, foe), ...own(GUARDS, foe)]))];
  const cost = hand.reduce((s, id) => s + card(id).cost, 0);
  return { race, foe, gas: Math.min(10, Math.max(1, cost - (level >= 5 ? between(1, 3) : 0))), treasury: 0, mine, theirs, hand };
}

const moves = (g: GameState) => legalActions(g, 0).filter((a) => a.type !== 'endTurn');
function luck(p: Puzzle, most: number): number {
  const start = puzzleState(p);
  let wins = 0;
  for (let i = 0; i < PLAYOUTS; i++) {
    if (i === 300 && wins > 300 * most * 2 + 5) return 1; // far too easy already
    let g = start;
    for (let as = moves(g); as.length; as = moves(g)) {
      g = applyAction(g, 0, as[Math.floor(rand() * as.length)]).state;
      if (g.status !== 'active') break;
    }
    if (puzzleWon(g)) wins++;
  }
  return wins / PLAYOUTS;
}
/** Fast and repeatable (mulberry32): playouts draw millions of these. */
let r = 1;
function rand() {
  r = (r + 0x6d2b79f5) | 0;
  let t = Math.imul(r ^ (r >>> 15), 1 | r);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const bot = greedyBot();

/** The house bot, which plays every other duel, sees it at once: then it is not a puzzle. */
function botWins(p: Puzzle): boolean {
  let g = puzzleState(p);
  for (let i = 0; i < 20 && g.status === 'active' && g.active === 0; i++) {
    const a = bot(g, 0);
    if (a.type === 'endTurn') break;
    g = applyAction(g, 0, a).state;
  }
  return puzzleWon(g);
}

function makeLevel(level: number): Puzzle[] {
  const L = LEVELS[level], out: Puzzle[] = [], seen = new Set<string>();
  n = level * 1e7;
  r = level + 1;
  while (out.length < WEEKS) {
    const p = candidate(level, RACES[(out.length + level) % RACES.length]); // you play each race in turn
    if (new Set(p.hand).size < p.hand.length) continue;
    // As much as can be won, and no more, or a stronger line would leave the target behind.
    const most = mostDamage(p, MAX_POSITIONS);
    if (!most || most < 4 || most > 20) continue;
    p.treasury = most;
    const id = JSON.stringify(p);
    if (seen.has(id)) continue;
    seen.add(id);
    const line = solve(puzzleState(p), MAX_POSITIONS);
    if (!line || line.length < L.moves[0] || line.length > L.moves[1]) continue;
    const wasted = p.hand.filter((_, i) => solve(puzzleState({ ...p, hand: p.hand.filter((__, j) => j !== i) }), MAX_POSITIONS)).length;
    if (wasted > L.decoys || (level > 0 && botWins(p))) continue;
    const l = luck(p, L.luck[1]);
    if (l < L.luck[0] || l > L.luck[1]) continue;
    out.push(p);
  }
  return out;
}

// One process per weekday, side by side: with an argument this makes that weekday's list and prints it.
if (process.argv[2]) {
  console.log(JSON.stringify(makeLevel(Number(process.argv[2]))));
  process.exit(0);
}
const out = await Promise.all(LEVELS.map(async (_, i) => {
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), String(i)]);
  return JSON.parse(stdout) as Puzzle[];
}));

const row = (p: Puzzle) => `    ['${p.race}', '${p.foe}', ${p.gas}, ${p.treasury}, [${p.mine.join(', ')}], [${p.theirs.join(', ')}], [${p.hand.join(', ')}]],`;
writeFileSync(new URL('../src/puzzles.data.ts', import.meta.url), `// Made by \`pnpm puzzles\` (scripts/puzzles.ts). Don't edit by hand.
import type { Puzzle } from './puzzle.ts';
import type { Race } from './types.ts';

type Row = [race: Race, foe: Race, gas: number, treasury: number, mine: number[], theirs: number[], hand: number[]];
const rows: Row[][] = [
${out.map((l) => `  [\n${l.map(row).join('\n')}\n  ],`).join('\n')}
];

/** One list per weekday, Monday first. */
export const PUZZLES: Puzzle[][] = rows.map((l) => l.map(([race, foe, gas, treasury, mine, theirs, hand]) => ({ race, foe, gas, treasury, mine, theirs, hand })));
`);
