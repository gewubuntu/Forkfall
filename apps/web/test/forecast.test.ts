import { applyAction, createScriptedMatch, viewFor, type GameState } from '@forkfall/engine';
import { describe, expect, it } from 'vitest';
import { forecastAttack, lethalNow } from '../src/game/forecast.ts';

const VALIDATOR = 34, GUARD = 33, DRONE = 1000, CRITTER = 25;
const filler = Array<number>(10).fill(VALIDATOR);
/** Seat 0 to move, with units that can already attack. */
const board = (mine: number[], theirs: number[], treasury: [number, number] = [25, 25]): GameState => createScriptedMatch({
  matchId: 'forecast', first: 0, treasury, board: [mine, theirs],
  players: [{ address: '0x' + '1'.repeat(40), race: 'degens', deck: filler }, { address: '0x' + '2'.repeat(40), race: 'agents', deck: filler }],
}).state;

describe('attack forecast', () => {
  it.each([
    ['one Drone into a Validator', [DRONE], [VALIDATOR]],
    ['two Drones trading', [DRONE], [DRONE]],
    ['a Validator into a Drone', [VALIDATOR], [DRONE]],
    ['a swarm, whose attack comes from its board', [CRITTER, CRITTER, CRITTER], [VALIDATOR]],
  ])('says what the engine then does: %s', (_n, mine, theirs) => {
    const g = board(mine, theirs);
    const v = viewFor(g, 0);
    const [a] = g.players[0].board, [t] = g.players[1].board;
    const f = forecastAttack(v, 0, a, t);
    const after = applyAction(g, 0, { type: 'attack', attacker: a.uid, target: t.uid }).state;
    const left = (seat: 0 | 1, uid: number) => after.players[seat].board.find((u) => u.uid === uid)?.health;
    expect(left(1, t.uid)).toBe(f.kills ? undefined : t.health - f.deals);
    expect(left(0, a.uid)).toBe(f.dies ? undefined : a.health - f.takes);
  });

  it('calls lethal only when the ready units together reach the Treasury and no Guard is in the way', () => {
    const uids = (g: GameState) => g.players[0].board.map((u) => u.uid);
    const two = board([DRONE, DRONE], [], [25, 2]);
    expect(lethalNow(viewFor(two, 0), 0, uids(two))).toBe(true);
    expect(lethalNow(viewFor(two, 0), 0, uids(two).slice(1))).toBe(false);
    const guarded = board([DRONE, DRONE], [GUARD], [25, 2]);
    expect(lethalNow(viewFor(guarded, 0), 0, uids(guarded))).toBe(false);
    expect(lethalNow(viewFor(two, 0), 0, [])).toBe(false);
  });
});
