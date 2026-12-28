import { Component, lazy, Suspense, useLayoutEffect, type ComponentType, type ReactNode } from 'react';
import { knowsWallet } from './lib/boot.ts';
import { isChunkLoadError, reloadForNewBuild } from './lib/chunkReload.ts';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { useAuth } from './auth/AuthProvider.tsx';
import { Logo } from './components/Logo.tsx';
import { useConnectModal } from './components/ConnectModal.tsx';
import { TestnetBanner } from './components/TestnetBanner.tsx';
import { WalletButton } from './components/WalletButton.tsx';
import { ComingSoon, Home } from './pages/Home.tsx';
import { Landing } from './pages/Landing.tsx';
import { ChallengeAlert } from './components/Challenges.tsx';
import { SignInGate } from './pages/SignInGate.tsx';

// Every other page loads on first visit (its own chunk), so the landing page and sign-in stay light on a phone.
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const Economy = page(() => import('./pages/Economy.tsx'), 'Economy');
const Metrics = page(() => import('./pages/Metrics.tsx'), 'Metrics');
const Learn = page(() => import('./pages/Learn.tsx'), 'Learn');
const Challenge = page(() => import('./pages/Challenge.tsx'), 'Challenge');
const Collection = page(() => import('./pages/Collection.tsx'), 'Collection');
const DeckBuilder = page(() => import('./pages/DeckBuilder.tsx'), 'DeckBuilder');
const Decks = page(() => import('./pages/Decks.tsx'), 'Decks');
const Match = page(() => import('./pages/Match.tsx'), 'Match');
const Matches = page(() => import('./pages/Matches.tsx'), 'Matches');
const Pass = page(() => import('./pages/Pass.tsx'), 'Pass');
const Sealed = page(() => import('./pages/Sealed.tsx'), 'Sealed');
const Play = page(() => import('./pages/Play.tsx'), 'Play');
const Run = page(() => import('./pages/Run.tsx'), 'Run');
const Puzzle = page(() => import('./pages/Puzzle.tsx'), 'Puzzle');
const Profile = page(() => import('./pages/Profile.tsx'), 'Profile');
const Replay = page(() => import('./pages/Replay.tsx'), 'Replay');
const pageLoading = <div className="gate"><span className="spinner" aria-label="Loading" /></div>;

// A preloaded chunk from an older build (the tab outlived a deploy): reload into the new one instead of failing.
if (typeof window !== 'undefined') window.addEventListener('vite:preloadError', (e) => { if (reloadForNewBuild()) e.preventDefault(); });

/** Catches a page that failed to load: reloads once for a stale build, otherwise offers a reload instead of a blank screen. */
class PageErrorBoundary extends Component<{ children: ReactNode; path: string }, { error: unknown; path: string }> {
  state = { error: null as unknown, path: this.props.path };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  static getDerivedStateFromProps(p: { path: string }, s: { error: unknown; path: string }) {
    return p.path !== s.path ? { error: null, path: p.path } : null; // navigating away clears the error
  }
  componentDidCatch(error: unknown) { if (isChunkLoadError(error)) reloadForNewBuild(); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="gate"><div className="card" role="alert">
        <h2>This page didn’t load</h2>
        <p className="lead">{isChunkLoadError(this.state.error) ? 'A new version of Forkfall is out. Reload to get it.' : 'Something went wrong showing this page.'}</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
      </div></div>
    );
  }
}

const NAV = [
  { to: '/play', label: 'Play', icon: 'M4 3h3v2h3v2h3v2h2v2h-2v2h-3v2H7v2H4z' },
  { to: '/pass', label: 'Pass', icon: 'M3 4h14v5h-3v2h3v5H3v-5h3V9H3zM9 7v2h2V7zM9 11v2h2v-2z' },
  { to: '/collection', label: 'Collection', icon: 'M3 5h8v12H3zM12 3h5v12h-4v-2h2V5h-3z' },
  { to: '/decks', label: 'Decks', icon: 'M3 3h14v3H3zM3 8h14v3H3zM3 13h14v3H3z' },
  { to: '/matches', label: 'Matches', icon: 'M4 3h2v14H4zM7 4h9v2h-2v3h2v2H7z' },
];
const HOME_ICON = 'M9 2h2v2h2v2h2v2h2v9h-5v-5H8v5H3V8h2V6h2V4h2z';
/** Tab icons on the art's own pixel grid. */
const TabIcon = ({ d }: { d: string }) => <svg viewBox="0 0 20 20" width="20" height="20" fill="currentColor" shapeRendering="crispEdges" aria-hidden><path fillRule="evenodd" d={d} /></svg>;

export function App() {
  const auth = useAuth();
  const modal = useConnectModal();
  const signedIn = auth.status === 'signedIn';
  const path = useLocation().pathname;
  // A replay (/matches/:id) is a board too; the match list (/matches) is not.
  // The front page needs neither the referee nor a wallet: it shows while the config loads, and when it can't.
  const landing = path === '/' && !auth.wallet && (auth.status === 'disconnected' || !knowsWallet());
  const inMatch = path.startsWith('/match/') || path.startsWith('/learn/') || /^\/matches\/[^/]/.test(path);
  // Phones hide the header and banner on the board and lock pull-to-refresh (game.css, html.in-match). Set before
  // the first paint, or the board jumps up when the header disappears (a layout shift).
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('in-match', inMatch);
    return () => document.documentElement.classList.remove('in-match');
  }, [inMatch]);

  return (
    <>
      <TestnetBanner />
      <header className={`header${landing ? ' header-over' : ''}`}>
        <Logo />
        {signedIn && (
          <nav className="nav" aria-label="Main">
            {NAV.map((n) => <NavLink key={n.to} to={n.to}>{n.label}</NavLink>)}
          </nav>
        )}
        <div className="spacer" />
        {auth.status !== 'offline' && auth.status !== 'loading' && <WalletButton />}
      </header>
      <main><PageErrorBoundary path={path}><Suspense fallback={pageLoading}>{body()}</Suspense></PageErrorBoundary></main>
      {signedIn && <ChallengeAlert />}
      {signedIn && !inMatch && (
        <nav className="mobile-nav" aria-label="Main">
          <NavLink to="/" end><TabIcon d={HOME_ICON} />Home</NavLink>
          {NAV.map((n) => <NavLink key={n.to} to={n.to}><TabIcon d={n.icon} />{n.label}</NavLink>)}
        </nav>
      )}
    </>
  );

  function body() {
    if (landing) return <Landing onConnect={modal.open} />;
    // Lessons run entirely in the browser: no wallet, no sign-in, not even the server.
    if ((path === '/learn' || path.startsWith('/learn/')) && auth.status !== 'loading') return <Learn />;
    // Fork Run too: a whole game mode with nothing to sign.
    if (path === '/run' && auth.status !== 'loading') return <Run />;
    if (path === '/puzzle' && auth.status !== 'loading') return <Puzzle />;
    // The economy page is public: no wallet, no sign-in.
    if (path === '/economy' && auth.status !== 'loading') return <Economy />;
    // The alpha numbers are public aggregates too.
    if (path === '/metrics' && auth.status !== 'loading' && auth.status !== 'offline') return <Metrics />;
    // A challenge link works before sign-in: it shows who challenged you and walks you through connecting.
    if (path.startsWith('/challenge/') && auth.status !== 'loading' && auth.status !== 'offline') {
      return <Routes><Route path="/challenge/:code" element={<Challenge />} /></Routes>;
    }
    switch (auth.status) {
      case 'loading':
        return <div className="gate"><span className="spinner" aria-label="Loading" /></div>;
      case 'offline':
        return (
          <div className="gate"><div className="card">
            <h2>Can’t reach the game server</h2>
            <p className="lead">Matches, your collection and quests need it. Your cards are safe on-chain. Fork Run and the daily puzzle work without it.</p>
            <div className="row-end">
              <button className="btn btn-primary" onClick={() => location.reload()}>Try again</button>
              <Link className="btn" to="/run">Play Fork Run</Link>
              <Link className="btn" to="/puzzle">Daily puzzle</Link>
            </div>
          </div></div>
        );
      case 'disconnected':
        return <Landing onConnect={modal.open} />;
      case 'wrongChain':
      case 'needsSignIn':
      case 'signingIn':
        return <SignInGate />;
      case 'signedIn':
        return (
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/play" element={<Play />} />
            <Route path="/match/:id" element={<Match />} />
            <Route path="/collection" element={<Collection />} />
            <Route path="/pass" element={<Pass />} />
            <Route path="/sealed" element={<Sealed />} />
            <Route path="/decks" element={<Decks />} />
            <Route path="/decks/new" element={<DeckBuilder />} />
            <Route path="/matches" element={<Matches />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/matches/:id" element={<Replay />} />
            <Route path="*" element={<ComingSoon title="Not found" />} />
          </Routes>
        );
    }
  }
}
