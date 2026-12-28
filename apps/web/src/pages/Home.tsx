import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider.tsx';
import { LearnBanner } from '../components/LearnBanner.tsx';
import { PassPanel } from '../components/PassPanel.tsx';
import { QuestPanel } from '../components/QuestPanel.tsx';
import { IncomingChallenges } from '../components/Challenges.tsx';
import { sprite } from '../lib/art.ts';

const MODES: { to: string; title: string; sprite: number; color: string; text: string }[] = [
  { to: '/play', title: 'Find a match', sprite: 32, color: 'var(--base-2)', text: 'Ranked, casual, a friend or the practice bot.' },
  { to: '/run', title: 'Fork Run', sprite: 8, color: 'var(--agents)', text: 'Seven solo duels. A power-up after each win.' },
  { to: '/puzzle', title: 'Puzzle', sprite: 9, color: 'var(--warn)', text: 'One turn to win. A new board every day.' },
  { to: '/sealed', title: 'Sealed', sprite: 16, color: 'var(--prophets)', text: 'Six packs, one deck, up to seven wins.' },
];
const MORE = [
  { to: '/collection', title: 'Collection', text: 'Starter decks, packs and crafting' },
  { to: '/decks', title: 'Decks', text: 'Build and share 30-card decks' },
  { to: '/matches', title: 'Matches', text: 'History, replays and the season ladder' },
  { to: '/profile', title: 'Profile', text: 'Titles, verification and your agents' },
];

export function Home() {
  const { me } = useAuth();
  if (!me) return null;
  return (
    <div className="page">
      <h1 className="home-title">What are you playing?</h1>
      <div className="home-modes">
        {MODES.map((m, i) => (
          <Link className={`home-mode ${i === 0 ? 'main' : ''}`} style={{ ['--mc' as string]: m.color }} to={m.to} key={m.to}>
            <img {...sprite(m.sprite)} alt="" />
            <span><b>{m.title}</b><small>{m.text}</small></span>
          </Link>
        ))}
      </div>
      <LearnBanner />
      <IncomingChallenges />
      <QuestPanel />
      <PassPanel />
      <nav className="home-more" aria-label="More">
        {MORE.map((m) => <Link to={m.to} key={m.to}><b>{m.title}</b><small>{m.text}</small></Link>)}
      </nav>
    </div>
  );
}

export function ComingSoon({ title }: { title: string }) {
  return (
    <div className="page">
      <div className="panel empty">
        <h2>{title}</h2>
        <p>There’s nothing at this address.</p>
        <Link className="btn" to="/">Back home</Link>
      </div>
    </div>
  );
}
