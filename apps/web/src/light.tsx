import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/700.css';
import '@fontsource-variable/inter';
import './styles/app.css';
import './styles/game.css';
import './landing/landing.css';

import { lazy, StrictMode, Suspense, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { Logo } from './components/Logo.tsx';
import { TestnetBanner } from './components/TestnetBanner.tsx';
import { CONNECT_URL, knowsWallet, needsFullApp } from './lib/boot.ts';
import { reloadForNewBuild } from './lib/chunkReload.ts';
import { captureRef } from './lib/invite.ts';

/*
 * Entry for light.html: the landing page, a lesson, Fork Run or the daily puzzle. They run entirely in the browser, so
 * this page leaves out the wallet stack (wagmi, viem's clients, sign-in) that main.tsx loads for every other page, and
 * needs no server once it's open. Following a link to anything else loads the full app.
 */

const LandingLater = lazy(() => import('./pages/Landing.tsx').then((m) => ({ default: m.Landing })));
let LandingNow: typeof import('./pages/Landing.tsx').Landing | undefined;
const Learn = lazy(() => import('./pages/Learn.tsx').then((m) => ({ default: m.Learn })));
const Run = lazy(() => import('./pages/Run.tsx').then((m) => ({ default: m.Run })));
const Puzzle = lazy(() => import('./pages/Puzzle.tsx').then((m) => ({ default: m.Puzzle })));

window.addEventListener('vite:preloadError', (e) => { if (reloadForNewBuild()) e.preventDefault(); });

const loading = <div className="gate"><span className="spinner" aria-label="Loading" /></div>;

/**
 * Any other page: load it from the server, which sends the full app (index.html). The page file itself (/light.html,
 * opened by hand) would only come back here, so it goes to the landing page instead.
 */
function FullApp() {
  useLayoutEffect(() => {
    if (location.pathname.endsWith('.html')) location.replace('/');
    else location.reload();
  }, []);
  return loading;
}

function LightShell() {
  const path = useLocation().pathname;
  // As on the match board in the full app: phones hide the header and banner (game.css, html.in-match).
  // Fork Run sets it itself, only while a duel is on.
  const lesson = path.startsWith('/learn/');
  useLayoutEffect(() => { document.documentElement.classList.toggle('in-match', lesson); }, [lesson]);
  const connect = () => location.assign(CONNECT_URL);
  const landing = path === '/' && !knowsWallet();
  const Landing = LandingNow ?? LandingLater;
  return (
    <>
      <TestnetBanner />
      <header className={`header${landing ? ' header-over' : ''}`}>
        <Logo />
        <div className="spacer" />
        {landing && <button className="btn" onClick={connect}>Connect wallet</button>}
      </header>
      <main>
        <Suspense fallback={loading}>
          <Routes>
            <Route path="/" element={landing ? <Landing onConnect={connect} /> : <FullApp />} />
            <Route path="/learn/:id" element={<Learn />} />
            <Route path="/run" element={<Run />} />
            <Route path="/puzzle" element={<Puzzle />} />
            <Route path="*" element={<FullApp />} />
          </Routes>
        </Suspense>
      </main>
    </>
  );
}

if (needsFullApp()) await import('./main.tsx');
else {
  captureRef(); // first: a click in the prerendered hero leaves this page, and an invite must not be lost with it
  // The landing page's hero is in the HTML already (landingFirstPaint in vite.config.ts): wait for its code here, so
  // React takes over from the same picture. A lazy page would show a spinner in between.
  if (location.pathname === '/') LandingNow = (await import('./pages/Landing.tsx')).Landing;
  createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><LightShell /></BrowserRouter></StrictMode>);
}
