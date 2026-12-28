import { BOONS, RACES, RUN_DUELS, type Action, type Race, type RunState, type Seat } from '@forkfall/engine';

/** Fork Run progress lives in this browser only: runs are unrewarded, so nothing needs to be trusted. */
export interface SavedRun {
  /** The UTC day of a Daily Run; null for a free run. */
  day: string | null;
  run: RunState;
  /** Moves of the duel in progress (both seats), enough to rebuild it. */
  moves: { seat: Seat; action: Action }[];
}
export interface DailyResult { wins: number; path: (0 | 1)[]; cleared: boolean; race: Race }
export interface RunStats { runs: number; best: number; cleared: number; daily: Record<string, DailyResult> }

const RUN = 'ff.run.v1', STATS = 'ff.run.stats.v1';
const EMPTY: RunStats = { runs: 0, best: 0, cleared: 0, daily: {} };
/** Old daily results are only history: keep the last few weeks. */
const KEEP_DAYS = 30;

const read = <T>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: the run just isn't saved */ } };

export const utcDay = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
export const msToNextDay = (now = Date.now()) => 86_400_000 - (now % 86_400_000);

/** Damaged or from another version: such a save is dropped, or /run would fail on it at every visit. */
function validRun(r: SavedRun | null): r is SavedRun {
  const run = r?.run;
  return !!run && Array.isArray(r.moves) && (r.day === null || typeof r.day === 'string')
    && typeof run.seed === 'string' && RACES.includes(run.race) && (run.phase === 'duel' || run.phase === 'fork')
    && Number.isInteger(run.wins) && run.wins >= 0 && run.wins < RUN_DUELS
    && Array.isArray(run.path) && Array.isArray(run.boons) && run.boons.every((id) => BOONS.some((b) => b.id === id));
}
export const loadRun = (): SavedRun | null => { const r = read<SavedRun>(RUN); return validRun(r) ? r : null; };
export const saveRun = (r: SavedRun) => write(RUN, r);
export const clearRun = () => { try { localStorage.removeItem(RUN); } catch { /* ignore */ } };

const num = (v: unknown) => (typeof v === 'number' && v >= 0 ? v : 0);
export function loadStats(): RunStats {
  const s = read<Partial<RunStats>>(STATS) ?? EMPTY;
  const daily = Object.entries(s.daily ?? {}).filter(([, d]) => RACES.includes(d?.race) && Array.isArray(d.path) && Number.isInteger(d.wins));
  return { runs: num(s.runs), best: num(s.best), cleared: num(s.cleared), daily: Object.fromEntries(daily) };
}

/** Count a finished run. The first result of a day is that day's; a second one never replaces it. */
export function withResult(s: RunStats, { day, run }: Pick<SavedRun, 'day' | 'run'>): RunStats {
  const cleared = run.phase === 'cleared';
  const daily = { ...s.daily };
  if (day && !daily[day]) daily[day] = { wins: run.wins, path: run.path, cleared, race: run.race };
  const kept = Object.keys(daily).sort().slice(-KEEP_DAYS);
  return {
    runs: s.runs + 1, best: Math.max(s.best, run.wins), cleared: s.cleared + (cleared ? 1 : 0),
    daily: Object.fromEntries(kept.map((d) => [d, daily[d]])),
  };
}
export function recordResult(r: Pick<SavedRun, 'day' | 'run'>): RunStats {
  const next = withResult(loadStats(), r);
  write(STATS, next);
  return next;
}
