import { applyAction, createScriptedMatch, effectiveAttack, legalActions } from './engine.ts';
import { PUZZLES } from './puzzles.data.ts';
import type { Action, GameState, Race } from './types.ts';

/**
 * Daily puzzle: a board, a few cards, one turn, and a way to win it. Everyone gets the same one on a UTC day, from a
 * Monday anyone can solve to a Sunday that takes a while. The rules are the engine's own.
 *
 * The puzzles are made ahead of time (`pnpm puzzles`, scripts/puzzles.ts) and kept in puzzles.data.ts, each one proven
 * winnable by `solve`. A change to a card can break one: test/puzzle.test.ts solves them all again. Like Fork Run they
 * are local and unrefereed, so they may never pay out.
 */
export interface Puzzle {
  race: Race;
  foe: Race;
  gas: number;
  /** The enemy Treasury to bring to 0. */
  treasury: number;
  mine: number[];
  theirs: number[];
  hand: number[];
}

/** Your own Treasury: no puzzle is about it. */
const SAFE = 25;

/** The puzzle's board, at the start of your only turn (you are seat 0). */
export function puzzleState(p: Puzzle, id = 'puzzle'): GameState {
  const { state: g } = createScriptedMatch({
    matchId: id, first: 0, board: [p.mine, p.theirs], treasury: [SAFE, p.treasury],
    players: [{ address: '0x1', race: p.race, deck: Array<number>(8).fill(34) }, { address: '0x2', race: p.foe, deck: Array<number>(8).fill(34) }],
  });
  const me = g.players[0];
  me.gas = me.maxGas = p.gas;
  me.hand = p.hand.map((cardId) => ({ uid: g.nextUid++, cardId }));
  me.deck = [];
  g.players[1].hand = [];
  return g;
}

const moves = (g: GameState) => legalActions(g, 0).filter((a) => a.type !== 'endTurn');
export const puzzleWon = (g: GameState) => g.status === 'ended' && g.winner === 0;
/** Nothing left to try this turn. */
export const puzzleStuck = (g: GameState) => g.status === 'active' && moves(g).length === 0;

/** What a position is worth this turn, without uids: two equal Drones make one position, not two. */
function key(g: GameState): string {
  const [me, op] = g.players;
  const unit = (seat: 0 | 1) => (u: (typeof me.board)[number]) =>
    `${u.cardId}:${effectiveAttack(g, seat, u)}:${u.attack}:${u.health}:${u.attacksThisTurn}:${u.rushThisTurn || u.summonedTurn < g.turn ? 1 : 0}`;
  return [op.treasury, me.gas, me.discount, me.hand.map((h) => h.cardId).sort().join(), me.board.map(unit(0)).sort().join(), op.board.map(unit(1)).sort().join()].join('|');
}

/** The shortest winning line this turn, or null when there is none (or none among the first `limit` positions). */
export function solve(start: GameState, limit = Infinity): Action[] | null {
  let layer: { g: GameState; line: Action[] }[] = [{ g: start, line: [] }];
  const seen = new Set([key(start)]);
  while (layer.length) {
    const next: typeof layer = [];
    for (const { g, line } of layer) {
      for (const a of moves(g)) {
        const r = applyAction(g, 0, a).state;
        if (puzzleWon(r)) return [...line, a];
        if (r.status !== 'active') continue;
        const k = key(r);
        if (seen.has(k)) continue;
        if (seen.add(k).size > limit) return null;
        next.push({ g: r, line: [...line, a] });
      }
    }
    layer = next;
  }
  return null;
}

/** The most a turn can take off the enemy Treasury, or null past `limit` positions. For making puzzles. */
export function mostDamage(p: Puzzle, limit = Infinity): number | null {
  const start = puzzleState({ ...p, treasury: 1000 });
  const queue = [start], seen = new Set([key(start)]);
  let best = 0;
  for (const g of queue) {
    best = Math.max(best, 1000 - g.players[1].treasury);
    for (const a of moves(g)) {
      const r = applyAction(g, 0, a).state, k = key(r);
      if (r.status !== 'active' || seen.has(k)) continue;
      if (seen.add(k).size > limit) return null;
      queue.push(r);
    }
  }
  return best;
}

/** The first one anybody meets: a Guard in the way, and a card that goes around it. Two different lines win. */
export const FIRST_PUZZLE: Puzzle = { race: 'degens', foe: 'agents', gas: 1, treasury: 6, mine: [38, 26], theirs: [33], hand: [29] };

const DAY_MS = 86_400_000;
/** 1 (Monday) to 7 (Sunday): how hard the day's puzzle is. */
export const puzzleLevel = (day: string): number => ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

/** The puzzle of a UTC day (`2026-12-28`). */
export function dailyPuzzle(day: string): Puzzle {
  const level = puzzleLevel(day);
  // 1970-01-05 was a Monday.
  const week = Math.floor((Date.parse(`${day}T00:00:00Z`) / DAY_MS - 4) / 7);
  const all = PUZZLES[level - 1];
  return all[((week % all.length) + all.length) % all.length];
}

/** The days of `day`'s week, Monday first. */
export function puzzleWeek(day: string): string[] {
  const monday = Date.parse(`${day}T00:00:00Z`) - (puzzleLevel(day) - 1) * DAY_MS;
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * DAY_MS).toISOString().slice(0, 10));
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const puzzleDayName = (day: string) => DAY_NAMES[puzzleLevel(day) - 1];
/** A result to post: the tries it took, never the moves. */
export const puzzleShareText = (day: string, tries: number): string =>
  `Forkfall puzzle ${day}\n${'🟥'.repeat(Math.min(tries - 1, 9))}🟩 ${puzzleDayName(day)}, ${tries === 1 ? 'first try' : `try ${tries}`}`;
