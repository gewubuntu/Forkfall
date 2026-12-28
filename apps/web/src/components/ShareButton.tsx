import { useState } from 'react';

/** Shares a result with a link back to its page: the phone's share sheet, or the clipboard. */
export function ShareButton({ text, path }: { text: string; path: string }) {
  const [state, setState] = useState<'' | 'copied' | 'failed'>('');
  const share = async () => {
    const full = `${text}\n${location.origin}${path}`;
    if (navigator.share) {
      try { await navigator.share({ text: full }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(full); setState('copied'); } catch { setState('failed'); }
  };
  return <button className="btn btn-lg" onClick={share}>{state === 'copied' ? 'Copied ✓' : state === 'failed' ? 'Couldn’t copy' : 'Share result'}</button>;
}
