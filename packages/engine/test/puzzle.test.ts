import { describe, expect, it } from 'vitest';
import {
  applyAction, CARDS, dailyPuzzle, FIRST_PUZZLE, legalActions, puzzleDayName, puzzleLevel, puzzleShareText, puzzleState, puzzleStuck, puzzleWeek, puzzleWon, solve,
} from '../src/index.ts';
import { PUZZLES } from '../src/puzzles.data.ts';
import type { Action, GameState } from '../src/types.ts';

const tries = (g: GameState) => legalActions(g, 0).filter((a) => a.type !== 'endTurn');
/** Play the turn out with whatever `random` picks, until it is won or nothing is left. */
function finish(g: GameState, random: () => number): GameState {
  while (g.status === 'active' && !puzzleStuck(g)) { const as = tries(g); g = applyAction(g, 0, as[Math.floor(random() * as.length)]).state; }
  return g;
}
const playOut = (g: GameState, line: Action[]) => line.reduce((s, a) => applyAction(s, 0, a).state, g);

describe('daily puzzles', () => {
  // A card change can break a puzzle that was fine when it was made: `pnpm puzzles` makes a new set.
  it.each(PUZZLES.map((list, i) => [i + 1, list] as const))('level %i: every puzzle can be won this turn, and none is a copy', (_level, list) => {
    for (const p of list) {
      const line = solve(puzzleState(p));
      expect(line, JSON.stringify(p)).not.toBeNull();
      expect(puzzleWon(playOut(puzzleState(p), line!)), JSON.stringify(p)).toBe(true);
    }
    expect(new Set(list.map((p) => JSON.stringify(p))).size).toBe(list.length);
  });

  it('gets harder towards Sunday: longer wins, and luck stops helping', () => {
    const moves = PUZZLES.map((list) => list.reduce((n, p) => n + solve(puzzleState(p))!.length, 0) / list.length);
    expect(moves[6], `moves to win: ${moves}`).toBeGreaterThan(moves[0] + 1);
    // How often moves picked at random win. The generator picks puzzles by this number.
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const luck = [0, 2, 4, 6].map((level) => {
      let wins = 0;
      for (const p of PUZZLES[level]) for (let i = 0; i < 60; i++) if (puzzleWon(finish(puzzleState(p), random))) wins++;
      return wins / (PUZZLES[level].length * 60);
    });
    for (let i = 1; i < luck.length; i++) expect(luck[i], `random wins: ${luck}`).toBeLessThan(luck[i - 1]);
  });

  it('can be got wrong: a bad first move leaves no win, and the turn ends with nothing left to try', () => {
    const g = puzzleState(FIRST_PUZZLE);
    const wrong = tries(g).map((a) => applyAction(g, 0, a).state).filter((s) => !puzzleWon(s) && solve(s) === null);
    expect(wrong.length).toBeGreaterThan(0);
    for (const s of wrong) {
      const end = finish(s, () => 0);
      expect(puzzleStuck(end)).toBe(true);
      expect(puzzleWon(end)).toBe(false);
    }
  });

  it('starts at the beginning of your only turn, with the hand and Gas it says', () => {
    const g = puzzleState(FIRST_PUZZLE);
    expect(g).toMatchObject({ active: 0, status: 'active' });
    expect(g.players[0]).toMatchObject({ gas: FIRST_PUZZLE.gas, maxGas: FIRST_PUZZLE.gas, deck: [] });
    expect(g.players[0].hand.map((h) => h.cardId)).toEqual(FIRST_PUZZLE.hand);
    expect(g.players[1]).toMatchObject({ treasury: FIRST_PUZZLE.treasury, hand: [] });
    // Nobody is sick from being summoned: every unit of yours that can attack is ready.
    const ready = new Set(legalActions(g, 0).flatMap((a) => (a.type === 'attack' ? [a.attacker] : [])));
    expect(ready.size).toBe(FIRST_PUZZLE.mine.length);
  });

  it('gives the first puzzle more than one way to win', () => {
    const g = puzzleState(FIRST_PUZZLE);
    const good = tries(g).filter((a) => { const s = applyAction(g, 0, a).state; return puzzleWon(s) || solve(s) !== null; });
    expect(good.length).toBeGreaterThanOrEqual(2);
  });

  it('never asks for a choice the puzzle board can’t offer (Ape, a prediction, a spell at the Treasury)', () => {
    for (const p of [FIRST_PUZZLE, ...PUZZLES.flat()]) {
      let g = puzzleState(p);
      for (const move of solve(g)!) {
        for (const a of legalActions(g, 0)) if (a.type === 'play') expect(a.ape || a.condition || a.target === 'enemyTreasury', JSON.stringify(p)).toBeFalsy();
        g = applyAction(g, 0, move).state;
      }
    }
  });

  it('only uses cards that exist', () => {
    for (const p of [FIRST_PUZZLE, ...PUZZLES.flat()]) for (const id of [...p.mine, ...p.theirs, ...p.hand]) expect(CARDS.some((c) => c.id === id), `card ${id}`).toBe(true);
  });
});

describe('the puzzle calendar', () => {
  it('runs from an easy Monday to a hard Sunday, in UTC', () => {
    expect(puzzleWeek('2026-12-30')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(puzzleWeek('2027-01-03')).toEqual(puzzleWeek('2026-12-28'));
    expect(puzzleWeek('2026-12-30').map(puzzleLevel)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(puzzleDayName('2026-12-28')).toBe('Monday');
    expect(puzzleDayName('2027-01-03')).toBe('Sunday');
  });
  it('gives a day its own puzzle, at the day’s level, and no repeat within 26 weeks', () => {
    const mondays = Array.from({ length: 26 }, (_, i) => new Date(Date.UTC(2026, 11, 28 + i * 7)).toISOString().slice(0, 10));
    expect(new Set(mondays.map((d) => JSON.stringify(dailyPuzzle(d)))).size).toBe(26);
    for (const d of puzzleWeek('2026-12-28')) expect(PUZZLES[puzzleLevel(d) - 1]).toContain(dailyPuzzle(d));
  });
  it('shares the tries, never the solution', () => {
    expect(puzzleShareText('2026-12-28', 1)).toBe('Forkfall puzzle 2026-12-28\n🟩 Monday, first try');
    expect(puzzleShareText('2027-01-03', 3)).toBe('Forkfall puzzle 2027-01-03\n🟥🟥🟩 Sunday, try 3');
    expect(puzzleShareText('2027-01-03', 40)).toContain('🟥'.repeat(9) + '🟩');
  });
});
