import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/700.css';
import '@fontsource-variable/inter';
import './styles/app.css';
import './styles/game.css';

import { StrictMode, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { Logo } from './components/Logo.tsx';
import { reloadForNewBuild } from './lib/chunkReload.ts';
import { Learn } from './pages/Learn.tsx';
import { Run } from './pages/Run.tsx';

/*
 * Entry for lesson.html: a lesson or Fork Run opened straight from a link. Both run entirely in the browser, so this page
 * leaves out the wallet stack (wagmi, viem, sign-in) that main.tsx loads for every other page, and only app.css and
 * game.css. Following a link to anything else reloads into the full app.
 */

window.addEventListener('vite:preloadError', (e) => { if (reloadForNewBuild()) e.preventDefault(); });

/**
 * Anywhere outside a lesson: load that page from the server, which serves the full app (index.html). The page file
 * itself (/lesson.html, opened by hand) would only serve this page again, so it goes to the lesson list instead.
 */
function FullApp() {
  useLayoutEffect(() => {
    if (window.location.pathname.endsWith('.html')) window.location.replace('/learn');
    else window.location.reload();
  }, []);
  return <div className="gate"><span className="spinner" aria-label="Loading" /></div>;
}

function LessonShell() {
  // As on the match board in the full app: phones hide the header and banner (game.css, html.in-match).
  // Fork Run sets it itself, only while a duel is on.
  const lesson = useLocation().pathname.startsWith('/learn/');
  useLayoutEffect(() => { document.documentElement.classList.toggle('in-match', lesson); }, [lesson]);
  return (
    <>
      <div className="testnet-banner">Testnet alpha: no real value. Never use a wallet that holds real funds.</div>
      <header className="header"><Logo /><div className="spacer" /></header>
      <main>
        <Routes>
          <Route path="/learn/:id" element={<Learn />} />
          <Route path="/run" element={<Run />} />
          <Route path="*" element={<FullApp />} />
        </Routes>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <LessonShell />
    </BrowserRouter>
  </StrictMode>,
);
