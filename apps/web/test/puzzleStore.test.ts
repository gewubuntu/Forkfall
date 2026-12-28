import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knowsWallet, needsFullApp, takeConnectRequest } from '../src/lib/boot.ts';
import { loadPuzzles, recordPuzzle } from '../src/lib/puzzleStore.ts';

let store: Record<string, string>;
beforeEach(() => {
  store = {};
  vi.stubGlobal('localStorage', new Proxy({}, {
    get: (_, k) => (k === 'getItem' ? (n: string) => store[n] ?? null : k === 'setItem' ? (n: string, v: string) => { store[n] = v; } : undefined),
    ownKeys: () => Object.keys(store),
    getOwnPropertyDescriptor: (_, k) => ({ value: store[String(k)], enumerable: true, configurable: true }),
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('solved puzzles', () => {
  it('keeps the first solve of a day, and remembers that the first puzzle is behind you', () => {
    expect(loadPuzzles()).toEqual({ first: false, days: {} });
    recordPuzzle(null, 2);
    expect(loadPuzzles()).toEqual({ first: true, days: {} });
    recordPuzzle('2026-12-28', 3);
    recordPuzzle('2026-12-28', 1);
    expect(loadPuzzles().days).toEqual({ '2026-12-28': 3 });
  });
  it('skips the first puzzle for someone who starts on /puzzle', () => {
    expect(recordPuzzle('2026-12-28', 1).first).toBe(true);
  });
  it('reads broken or hand-edited storage as nothing solved', () => {
    for (const bad of ['{', 'null', '[]', '{"first":1,"days":{"x":1,"2026-12-28":-1,"2026-12-29":"2"}}']) {
      store['ff.puzzle.v1'] = bad;
      expect(loadPuzzles(), bad).toEqual({ first: false, days: {} });
    }
  });
  it('forgets the oldest days first', () => {
    for (let d = 0; d < 405; d++) recordPuzzle(new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10), 1);
    const days = Object.keys(loadPuzzles().days);
    expect(days).toHaveLength(400);
    expect(days[0]).toBe('2026-01-06');
  });
});

describe('which bundle a visitor to / needs', () => {
  const at = (pathname: string, search = '') => {
    vi.stubGlobal('location', { pathname, search });
    vi.stubGlobal('history', { state: null, replaceState: (_: unknown, __: string, to: string) => vi.stubGlobal('location', { pathname: to, search: '' }) });
  };
  it('keeps a newcomer on the light page', () => {
    at('/', '?ref=0xabc');
    expect(knowsWallet()).toBe(false);
    expect(needsFullApp()).toBe(false);
  });
  it('loads the full app for a wallet it has seen, and only at /', () => {
    store['wagmi.recentConnectorId'] = '"io.metamask"';
    at('/');
    expect(needsFullApp()).toBe(true);
    at('/run');
    expect(needsFullApp()).toBe(false);
    store = { 'forkfall.session.0xabc': '{}' };
    at('/');
    expect(needsFullApp()).toBe(true);
  });
  it('loads it for "Connect wallet" too, and takes the request out of the address', () => {
    at('/');
    expect(takeConnectRequest()).toBe(false);
    at('/', '?connect=1');
    expect(needsFullApp()).toBe(true);
    expect(takeConnectRequest()).toBe(true);
    expect(location.search).toBe('');
  });
});
