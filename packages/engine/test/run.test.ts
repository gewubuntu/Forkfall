import { describe, expect, it } from 'vitest';
import {
  applyAction, BOONS, chooseFork, createDuel, dailyRunSeed, duelTreasury, finishDuel, forkOffer, greedyBot, keccakHex, legalActions, RACES, resumeDuel,
  RUN_BOT, RUN_DUELS, RUN_LADDER, RUN_YOU, runBotMove, runOpponent, runShareText, starterDeck, startRun,
  type Action, type BoonId, type GameState, type RunState, type Seat,
} from '../src/index.ts';

const seed = keccakHex('test-run');
const bot = greedyBot();
const withBoons = (...boons: BoonId[]): RunState => ({ ...startRun(seed, 'agents'), boons });

function playDuel(run: RunState) {
  let g = createDuel(run).state;
  const moves: { seat: Seat; action: Action }[] = [];
  while (g.status === 'active') {
    const seat = g.active;
    const action = seat === RUN_YOU ? bot(g, seat) : runBotMove(g, run.wins);
    moves.push({ seat, action });
    g = applyAction(g, seat, action).state;
  }
  return { g, moves };
}
function playRun(run: RunState, side: (r: RunState) => 0 | 1): RunState {
  while (run.phase === 'duel' || run.phase === 'fork') run = run.phase === 'fork' ? chooseFork(run, side(run)) : finishDuel(run, playDuel(run).g);
  return run;
}

describe('Fork Run', () => {
  it('is the same run for everyone on the same day, and another one the next day', () => {
    const a = startRun(dailyRunSeed('2026-12-28'), 'agents');
    const b = startRun(dailyRunSeed('2026-12-28'), 'agents');
    expect(createDuel(a)).toEqual(createDuel(b));
    expect(createDuel(startRun(dailyRunSeed('2026-12-29'), 'agents')).state.players).not.toEqual(createDuel(a).state.players);
    // Opponents and forks don't depend on the race you bring.
    const fork = (race: 'agents' | 'degens') => forkOffer({ ...startRun(a.seed, race), wins: 1, phase: 'fork' });
    expect(fork('degens')).toEqual(fork('agents'));
  });

  it('offers the same later forks whatever was taken before, apart from maxed boons', () => {
    let same = 0;
    for (let i = 0; i < 60; i++) {
      const won = (boon: BoonId): RunState => ({ ...startRun(keccakHex(`fork-${i}`), 'agents'), boons: [boon], path: [0], wins: 2, phase: 'fork' });
      const [none, swarm] = [forkOffer(won('vault')), forkOffer(won('swarm'))];
      if (none.includes('swarm')) expect(swarm).toContain(none.find((b) => b !== 'swarm'));
      else { expect(swarm).toEqual(none); same++; }
    }
    expect(same).toBeGreaterThan(30);
  });

  it('meets all four races before any repeats', () => {
    for (let i = 0; i < 20; i++) {
      const s = keccakHex(`cycle-${i}`);
      expect(new Set([0, 1, 2, 3].map((n) => runOpponent(s, n).race)).size).toBe(4);
    }
  });

  it('offers two different boons, never one that is maxed out', () => {
    const boons: BoonId[] = ['bodyguard', 'swarm', 'legend', 'battery', 'battery'];
    for (let i = 0; i < 60; i++) {
      const [a, b] = forkOffer({ seed: keccakHex(`o${i}`), race: 'agents', boons, path: [], wins: 5, phase: 'fork' });
      expect(a).not.toBe(b);
      expect(boons).not.toContain(a);
      expect(boons).not.toContain(b);
    }
    // Even a full run always has two to offer.
    expect(BOONS.reduce((n, b) => n + b.max, 0)).toBeGreaterThan(RUN_DUELS + 1);
  });

  it('applies each boon as its text says', () => {
    const base = createDuel(withBoons()).state;
    const you = (...b: BoonId[]) => createDuel(withBoons(...b)).state.players[RUN_YOU];
    const p = base.players[RUN_YOU];
    expect(p.treasury).toBe(25);
    expect(you('vault', 'vault').treasury).toBe(37);
    expect(you('battery').maxGas).toBe(p.maxGas + 1);
    expect(you('bodyguard').board.map((u) => u.cardId)).toEqual([33]);
    expect(you('swarm').board.map((u) => u.cardId)).toEqual([1000, 1000]);
    expect(you('insider').hand).toHaveLength(p.hand.length + 1);
    expect(you('headstart').discount).toBe(2);
    expect(createDuel(withBoons('short')).state.players[RUN_BOT].treasury).toBe(RUN_LADDER[0].treasury - 4);
    expect(duelTreasury({ ...withBoons('short', 'vault'), wins: 2 })).toEqual([31, RUN_LADDER[2].treasury - 4]);
    for (const [race, id] of [['agents', 8], ['prophets', 16], ['brokers', 24], ['degens', 32]] as const) {
      const g = createDuel({ ...startRun(seed, race), boons: ['legend'] }).state;
      expect(g.players[RUN_YOU].hand.map((h) => h.cardId)).toContain(id);
      expect(g.players[RUN_YOU].deck.length + g.players[RUN_YOU].hand.length).toBe(starterDeck(race).length);
    }
  });

  it('gives the extra Gas on your first turn whoever starts', () => {
    const starts = new Set<Seat>();
    for (let i = 0; i < 12; i++) {
      let g: GameState = createDuel({ ...startRun(keccakHex(`gas${i}`), 'agents'), boons: ['battery'] }).state;
      starts.add(g.active);
      if (g.active === RUN_BOT) g = applyAction(g, RUN_BOT, { type: 'endTurn' }).state;
      expect(g.players[RUN_YOU].gas).toBe(2);
      expect(legalActions(g, RUN_YOU).length).toBeGreaterThan(0);
    }
    expect(starts.size).toBe(2);
  });

  it('ends on the first loss, or after the last duel; a draw is not a win', () => {
    const run = startRun(seed, 'agents');
    const over = (winner: GameState['winner']): GameState => ({ ...createDuel(run).state, status: 'ended', winner });
    expect(finishDuel(run, over(RUN_BOT)).phase).toBe('lost');
    expect(finishDuel(run, over('draw')).phase).toBe('lost');
    expect(finishDuel(run, over(RUN_YOU))).toMatchObject({ phase: 'fork', wins: 1 });
    expect(finishDuel({ ...run, wins: RUN_DUELS - 1 }, over(RUN_YOU))).toMatchObject({ phase: 'cleared', wins: RUN_DUELS });
    expect(() => finishDuel(run, createDuel(run).state)).toThrow();
    expect(() => chooseFork(run, 0)).toThrow();
  });

  it('resumes a saved duel move for move, and refuses moves that no longer fit', () => {
    const run = startRun(seed, 'degens');
    const { moves } = playDuel(run);
    const half = moves.slice(0, 9);
    const g = resumeDuel(run, half)!.state;
    expect(resumeDuel(run, JSON.parse(JSON.stringify(half)))!.state).toEqual(g);
    expect(resumeDuel(run, moves)!.state.status).toBe('ended');
    expect(resumeDuel(run, [{ seat: g.active, action: { type: 'attack', attacker: 9999, target: 'treasury' } }])).toBeNull();
  });

  it('shares the path without naming a boon', () => {
    const lost: RunState = { ...startRun(seed, 'degens'), boons: ['vault', 'swarm', 'legend'], path: [0, 1, 0], wins: 3, phase: 'lost' };
    expect(runShareText(lost, 'Daily Run 2026-12-28')).toBe('Forkfall Daily Run 2026-12-28\n🟦🟩🟦🟥 3/7 · Degens');
    expect(runShareText({ ...lost, path: [0, 1, 0, 1, 1, 0], wins: 7, phase: 'cleared' }, 'Fork Run')).toContain('🏆 7/7');
  });

  // The difficulty the ladder is tuned to, played by the house bot itself: most runs get going, few are cleared, and
  // no race is the wrong pick.
  it('climbs: easy to start, rare to clear, fair to every race', () => {
    const N = 30;
    const wins = RACES.map((race) => Array.from({ length: N }, (_, i) => playRun(startRun(keccakHex(`tune${i}`), race), (r) => (r.wins % 2) as 0 | 1).wins));
    const all = wins.flat();
    const share = (f: (w: number) => boolean) => all.filter(f).length / all.length;
    expect(share((w) => w >= 2)).toBeGreaterThan(0.8);
    expect(share((w) => w === RUN_DUELS)).toBeGreaterThan(0.02);
    expect(share((w) => w === RUN_DUELS)).toBeLessThan(0.25);
    for (const w of wins) expect(w.reduce((a, b) => a + b, 0) / N).toBeGreaterThan(2.8);
  });
});
