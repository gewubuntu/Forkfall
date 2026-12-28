/** Daily puzzles solved in this browser: the day, and the tries it took. Unrewarded, so nothing needs to be trusted. */
export interface PuzzleStats { /** The first puzzle, shown to newcomers instead of the day's. */ first: boolean; days: Record<string, number> }

const KEY = 'ff.puzzle.v1';
/** Enough for "solved so far" to mean something, small enough for storage. */
const KEEP_DAYS = 400;

export function loadPuzzles(): PuzzleStats {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PuzzleStats> | null;
    const days = Object.entries(s?.days ?? {}).filter(([d, n]) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isInteger(n) && n > 0);
    return { first: s?.first === true, days: Object.fromEntries(days) };
  } catch { return { first: false, days: {} }; }
}

/** Record a solved puzzle (`day` null: the first one). The first solve of a day counts; solving it again changes nothing. */
export function recordPuzzle(day: string | null, tries: number): PuzzleStats {
  const s = loadPuzzles();
  const days = day && !s.days[day] ? { ...s.days, [day]: tries } : s.days;
  // Whoever solves a daily one needs no first puzzle any more.
  const next = { first: true, days: Object.fromEntries(Object.entries(days).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEEP_DAYS)) };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: it just isn't remembered */ }
  return next;
}
