import type { ForkfallClient } from '@forkfall/sdk';

/** The practice match started last in this tab and how it was set up, so its result screen can start another like it. */
export type PracticeOpts = Parameters<ForkfallClient['practice']>[0];
const KEY = 'ff.practice.v1';

export async function startPractice(client: ForkfallClient, opts: PracticeOpts): Promise<string> {
  const id = await client.practice(opts);
  try { sessionStorage.setItem(KEY, JSON.stringify({ id, opts })); } catch { /* storage blocked: Play again goes to the lobby */ }
  return id;
}

/** How `matchId` was set up, or null if it isn't the practice match this tab started last (a Sealed bot match, say). */
export function practiceOpts(matchId: string): PracticeOpts | null {
  try {
    const last = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { id: string; opts: PracticeOpts } | null;
    return last?.id === matchId ? last.opts : null;
  } catch { return null; }
}
