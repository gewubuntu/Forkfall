/**
 * Answer repeated reads from memory for `ttlMs`: every open page asks for the same chain data, and each read costs RPC
 * quota. Callers that arrive during a read share it. A failed read isn't kept.
 */
export function remember<T>(read: (key: string) => Promise<T>, ttlMs: number, max = 5000) {
  const kept = new Map<string, { at: number; value: Promise<T> }>();
  const get = (key: string): Promise<T> => {
    const k = kept.get(key);
    if (k && Date.now() - k.at < ttlMs) return k.value;
    const value = read(key);
    kept.delete(key); // back in at the end: the first key is the oldest
    kept.set(key, { at: Date.now(), value });
    if (kept.size > max) kept.delete(kept.keys().next().value!);
    value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); });
    return value;
  };
  return Object.assign(get, { forget: (key: string) => { kept.delete(key); } });
}
