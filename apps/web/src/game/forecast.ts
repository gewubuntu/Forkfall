import { APE_DISCOUNT, attackTargets, effectiveAttack, type GameState, type PlayerView, type Seat, type UnitState } from '@forkfall/engine';

/** What one attack would do, from what both players can see. */
export interface Forecast {
  /** Damage the target takes, and whether that destroys it. */
  deals: number;
  kills: boolean;
  /** Damage the attacker takes back, and whether it is destroyed. */
  takes: number;
  dies: boolean;
}

// The engine's combat helpers only read the boards, which a player's view carries unredacted.
const asState = (v: PlayerView) => v as unknown as GameState;

export const attackOf = (v: PlayerView, seat: Seat, u: UnitState) => effectiveAttack(asState(v), seat, u);

/** The result of `attacker` (on `seat`'s board) hitting an enemy unit. */
export function forecastAttack(v: PlayerView, seat: Seat, attacker: UnitState, target: UnitState): Forecast {
  const foe = (1 - seat) as Seat;
  const deals = attackOf(v, seat, attacker);
  const takes = attackOf(v, foe, target);
  return { deals, kills: deals >= target.health, takes, dies: takes >= attacker.health };
}

/** The units that could finish the enemy Treasury together this turn, with no Guard in the way. */
export function lethalNow(v: PlayerView, seat: Seat, ready: Iterable<number>): boolean {
  if (!attackTargets(asState(v), seat).includes('treasury')) return false;
  const uids = new Set(ready);
  const total = v.players[seat].board.filter((u) => uids.has(u.uid)).reduce((n, u) => n + attackOf(v, seat, u), 0);
  return total > 0 && total >= v.players[1 - seat].treasury;
}

export const apeCost = (cost: number) => Math.max(0, cost - APE_DISCOUNT);
