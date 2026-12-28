import type { RunState } from '@forkfall/engine';
import { describe, expect, it } from 'vitest';
import { nextReward } from '../src/lib/passReward.ts';
import { msToNextDay, utcDay, withResult, type RunStats } from '../src/lib/runStore.ts';

const none: RunStats = { runs: 0, best: 0, cleared: 0, daily: {} };
const run = (wins: number, phase: RunState['phase'] = 'lost'): RunState => ({ seed: '0x', race: 'degens', boons: [], path: [], wins, phase });

describe('Fork Run stats', () => {
  it('keeps the first result of a day, and counts every run', () => {
    let s = withResult(none, { day: '2026-12-28', run: run(3) });
    s = withResult(s, { day: '2026-12-28', run: run(6) });
    s = withResult(s, { day: null, run: run(7, 'cleared') });
    expect(s).toMatchObject({ runs: 3, best: 7, cleared: 1 });
    expect(Object.keys(s.daily)).toEqual(['2026-12-28']);
    expect(s.daily['2026-12-28'].wins).toBe(3);
  });
  it('forgets days older than the last 30', () => {
    let s = none;
    for (let d = 0; d < 40; d++) s = withResult(s, { day: utcDay(Date.UTC(2026, 10, 1 + d)), run: run(1) });
    expect(Object.keys(s.daily)).toHaveLength(30);
    expect(s.daily['2026-11-01']).toBeUndefined();
  });
  it('turns over at midnight UTC', () => {
    const t = Date.UTC(2026, 11, 28, 23, 59);
    expect(utcDay(t)).toBe('2026-12-28');
    expect(msToNextDay(t)).toBe(60_000);
  });
});

describe('next season pass reward', () => {
  const tiers = [{ tier: 1, premium: { cosmetic: 'cardBack' } }, { tier: 2, free: { scrap: 50 }, premium: { scrap: 50 } }] as Parameters<typeof nextReward>[0]['tiers'];
  it('skips tiers that pay this player nothing', () => {
    expect(nextReward({ tiers, tier: 0, premium: false })?.tier).toBe(2);
    expect(nextReward({ tiers, tier: 0, premium: true })?.tier).toBe(1);
    expect(nextReward({ tiers, tier: 2, premium: false })).toBeUndefined();
  });
});
