/*
 * Which of the two bundles a visitor needs. Pages that run entirely in the browser (the landing page, lessons, Fork Run,
 * the daily puzzle) come as light.html, without the wallet stack; everything else is index.html. The referee picks by
 * path (serveStatic in apps/server/src/http.ts), but only the browser knows whether someone has a wallet here.
 */

/** The landing page's "Connect wallet" goes here: the full app opens its connect dialog and drops the parameter. */
export const CONNECT_URL = '/?connect=1';
const wantsConnect = () => new URLSearchParams(location.search).has('connect');

/** Someone who has connected or signed in on this browser before: `/` is their home, not the landing page. */
export function knowsWallet(): boolean {
  try {
    return Object.keys(localStorage).some((k) => k.startsWith('forkfall.session.') || k === 'wagmi.recentConnectorId');
  } catch { return false; }
}

/** `/` for these visitors needs the full app, even though the referee sent the light page. */
export const needsFullApp = () => location.pathname === '/' && (wantsConnect() || knowsWallet());

let asked = false;
/** Whether the page was opened to connect a wallet. Clears the address bar, so a shared or reloaded link is just `/`. */
export function takeConnectRequest(): boolean {
  if (wantsConnect()) {
    asked = true;
    history.replaceState(history.state, '', location.pathname);
  }
  return asked;
}
