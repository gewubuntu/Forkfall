import type { PassStatus } from '@forkfall/sdk';

/** The nearest unreached tier that pays this player something (on the free track, or either one with premium). */
export const nextReward = (s: Pick<PassStatus, 'tiers' | 'tier' | 'premium'>) => s.tiers.slice(s.tier).find((t) => t.free || (s.premium && t.premium));
