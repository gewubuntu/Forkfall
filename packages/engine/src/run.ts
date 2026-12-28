import { RACES, starterDeck } from './cards.ts';
import { applyAction, createScriptedMatch, HAND_LIMIT, type ApplyResult } from './engine.ts';
import { greedyBot } from './bots.ts';
import { keccakHex, randWord, shuffle } from './rng.ts';
import type { Action, GameState, Race, Seat } from './types.ts';

/**
 * Fork Run: a solo ladder of duels against the house bot. Win a duel, choose one of two boons at the fork, meet a
 * stronger opponent. One loss ends the run. Everything (opponents, forks, shuffles) follows from the run's seed, so the
 * Daily Run is the same for everyone, and a run is saved as its choices and moves and rebuilt by replaying them.
 *
 * Boons only change how a duel is set up (Treasury, Gas, cards and units you start with). The rules of play are the
 * engine's own, unchanged, so what a player learns here holds in every other mode. Runs are local and unrewarded:
 * nothing here is refereed, so nothing here may ever pay out.
 */
export const RUN_DUELS = 7;
export const RUN_YOU: Seat = 0;
export const RUN_BOT: Seat = 1;

export type BoonId = 'vault' | 'battery' | 'bodyguard' | 'swarm' | 'insider' | 'headstart' | 'short' | 'legend';

export interface Boon {
  id: BoonId;
  name: string;
  /** One sentence, no keywords a new player wouldn't know. */
  text: string;
  /** Card whose art stands for it. */
  sprite: number;
  /** How often it can be taken in one run. */
  max: number;
}

const COLD_WALLET = 33, DRONE = 1000;

export const BOONS: Boon[] = [
  { id: 'vault', name: 'Deep Vault', text: 'Start every duel with 6 more Treasury.', sprite: 24, max: 3 },
  { id: 'battery', name: 'Spare Battery', text: 'Start every duel one Gas ahead.', sprite: 2, max: 2 },
  { id: 'bodyguard', name: 'Bodyguard', text: 'Start every duel with a 1/4 Guard in play. Enemies must attack it first.', sprite: COLD_WALLET, max: 1 },
  { id: 'swarm', name: 'Drone Escort', text: 'Start every duel with two 1/1 Drones in play.', sprite: DRONE, max: 1 },
  { id: 'insider', name: 'Insider Tip', text: 'Start every duel with one more card in hand.', sprite: 9, max: 2 },
  { id: 'headstart', name: 'Flash Discount', text: 'Your first card each duel costs 2 less Gas.', sprite: 35, max: 2 },
  { id: 'short', name: 'Short Seller', text: 'Every opponent starts with 4 less Treasury.', sprite: 25, max: 2 },
  { id: 'legend', name: 'Legendary Ally', text: 'Your race’s Legendary starts every duel in your hand.', sprite: 8, max: 1 },
];
export const boon = (id: BoonId): Boon => BOONS.find((b) => b.id === id)!;

const LEGEND: Record<Race, number> = { agents: 8, prophets: 16, brokers: 24, degens: 32 };

/** How each opponent is set up. The numbers are checked in test/run.test.ts. */
export const RUN_LADDER: { treasury: number; boons: BoonId[]; name: string }[] = [
  { name: 'Script Kiddie', treasury: 12, boons: [] },
  { name: 'Yield Farmer', treasury: 16, boons: [] },
  { name: 'Market Maker', treasury: 20, boons: ['insider'] },
  { name: 'Whale', treasury: 27, boons: ['swarm'] },
  { name: 'MEV Searcher', treasury: 27, boons: ['battery', 'insider'] },
  { name: 'Validator Cartel', treasury: 30, boons: ['bodyguard', 'battery'] },
  { name: 'The Hard Fork', treasury: 34, boons: ['battery', 'bodyguard', 'swarm', 'legend'] },
];

export interface RunState {
  seed: string;
  race: Race;
  /** Boons taken so far, in order: one per duel won, except after the last. */
  boons: BoonId[];
  /** Which side of each fork was taken: 0 left, 1 right. */
  path: (0 | 1)[];
  /** Duels won. */
  wins: number;
  phase: 'duel' | 'fork' | 'lost' | 'cleared';
}

/** The seed every player shares on a UTC day (`2026-12-28`). */
export const dailyRunSeed = (day: string): string => keccakHex('forkfall-daily-run', day);

const count = (boons: BoonId[], id: BoonId) => boons.filter((b) => b === id).length;

export const startRun = (seed: string, race: Race): RunState => ({ seed, race, boons: [], path: [], wins: 0, phase: 'duel' });

/** The opponent of duel `n` (0-based): all four races come up before any repeats. */
export function runOpponent(seed: string, n: number): { name: string; race: Race; treasury: number; boons: BoonId[] } {
  const cycle = shuffle(RACES, keccakHex(seed, `opponents-${Math.floor(n / RACES.length)}`));
  return { ...RUN_LADDER[n], race: cycle[n % RACES.length] };
}

/**
 * The two boons offered after winning duel `wins` (already counted), never one that is maxed out. The order is drawn
 * from every boon before the maxed ones drop out, so players on the same seed see the same fork whatever they took
 * before, except that a boon someone can't take again gives way to the next in line.
 */
export function forkOffer(run: RunState): [BoonId, BoonId] {
  const order = shuffle(BOONS, keccakHex(run.seed, `fork-${run.wins}`));
  const [a, b] = order.filter((o) => count(run.boons, o.id) < o.max);
  return [a.id, b.id];
}

export function chooseFork(run: RunState, side: 0 | 1): RunState {
  if (run.phase !== 'fork') throw new Error('no fork to choose at');
  return { ...run, boons: [...run.boons, forkOffer(run)[side]], path: [...run.path, side], phase: 'duel' };
}

/** Record a finished duel. A draw is not a win: it ends the run. */
export function finishDuel(run: RunState, g: GameState): RunState {
  if (run.phase !== 'duel' || g.status !== 'ended') throw new Error('no finished duel');
  if (g.winner !== RUN_YOU) return { ...run, phase: 'lost' };
  const wins = run.wins + 1;
  return { ...run, wins, phase: wins >= RUN_DUELS ? 'cleared' : 'fork' };
}

/** The Treasuries the run's current duel starts with: yours, then the opponent's. */
export const duelTreasury = (run: RunState): [number, number] =>
  [25 + 6 * count(run.boons, 'vault'), RUN_LADDER[run.wins].treasury - 4 * count(run.boons, 'short')];

/** The board of the run's current duel, before anyone has moved. */
export function createDuel(run: RunState): ApplyResult {
  const foe = runOpponent(run.seed, run.wins);
  const id = keccakHex(run.seed, `duel-${run.wins}`);
  const side = [{ race: run.race, boons: run.boons }, { race: foe.race, boons: foe.boons }] as const;
  const first = (randWord(id, 0) % 2) as Seat;
  // The Legendary replaces a card of the starter deck and is dealt from the top, so it is always in the opening hand.
  const deck = (s: Seat) => {
    const d = shuffle(starterDeck(side[s].race), keccakHex(id, `deck-${s}`));
    return side[s].boons.includes('legend') ? [LEGEND[side[s].race], ...d.slice(1)] : d;
  };
  const units = (s: Seat) => [
    ...Array<number>(count(side[s].boons, 'bodyguard')).fill(COLD_WALLET),
    ...Array<number>(count(side[s].boons, 'swarm') * 2).fill(DRONE),
  ];
  const r = createScriptedMatch({
    matchId: id,
    players: [
      { address: '0x' + '1'.repeat(40), race: run.race, deck: deck(0) },
      { address: '0x' + '2'.repeat(40), race: foe.race, deck: deck(1) },
    ],
    first,
    treasury: duelTreasury(run),
    board: [units(0), units(1)],
  });
  const g = r.state;
  for (const s of [0, 1] as const) {
    const p = g.players[s];
    const gas = count(side[s].boons, 'battery');
    p.maxGas += gas;
    if (s === g.active) p.gas += gas;
    p.discount += 2 * count(side[s].boons, 'headstart');
    for (let i = 0; i < count(side[s].boons, 'insider') && p.hand.length < HAND_LIMIT; i++) {
      const cardId = p.deck.shift()!;
      const uid = g.nextUid++;
      p.hand.push({ uid, cardId });
      r.events.push({ t: 'draw', seat: s, uid, cardId, private: true });
    }
  }
  return r;
}

const bot = greedyBot();
/** The opponent's next move. The first two opponents skip every fourth decision, to give a new player room. */
export function runBotMove(g: GameState, duel: number): Action {
  const a = bot(g, RUN_BOT);
  if (duel < 2 && a.type !== 'endTurn' && randWord(g.matchId, 1000 + g.turn * 31 + g.nextUid + g.players[RUN_BOT].hand.length) % 4 === 0) return { type: 'endTurn' };
  return a;
}

/** Rebuild a duel in progress from its saved moves (both seats'), or null if they no longer fit the rules. */
export function resumeDuel(run: RunState, moves: { seat: Seat; action: Action }[]): ApplyResult | null {
  try {
    let { state, events } = createDuel(run);
    for (const m of moves) {
      const r = applyAction(state, m.seat, m.action);
      state = r.state;
      events = [...events, ...r.events];
    }
    return { state, events };
  } catch { return null; }
}

/** The run in one line of squares (blue = left fork, green = right fork) and a caption: nothing that spoils a fork. */
export function runShareText(run: RunState, title: string): string {
  const row = [...run.path.map((s) => (s === 0 ? '🟦' : '🟩')), run.phase === 'cleared' ? '🏆' : run.phase === 'lost' ? '🟥' : ''].join('');
  const race = run.race[0].toUpperCase() + run.race.slice(1);
  return `Forkfall ${title}\n${row} ${run.wins}/${RUN_DUELS} · ${race}`;
}

