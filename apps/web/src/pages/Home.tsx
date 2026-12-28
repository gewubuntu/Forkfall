import { Link } from 'react-router';
import { useAuth } from '../auth/AuthProvider.tsx';
import { LearnBanner } from '../components/LearnBanner.tsx';
import { PassPanel } from '../components/PassPanel.tsx';
import { QuestPanel } from '../components/QuestPanel.tsx';
import { IncomingChallenges } from '../components/Challenges.tsx';
import { spriteSvg } from '../lib/art.ts';

const MODES: { to: string; title: string; sprite: number; text: string }[] = [
  { to: '/play', title: 'Find a match', sprite: 32, text: 'Ranked, casual, a friend or the practice bot.' },
  { to: '/run', title: 'Fork Run', sprite: 8, text: 'Seven solo duels. A power-up after each win.' },
  { to: '/sealed', title: 'Sealed', sprite: 16, text: 'Six packs, one deck, up to seven wins.' },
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
        {MODES.map((m) => (
          <Link className="home-mode" to={m.to} key={m.to}>
            <img src={spriteSvg(m.sprite)} alt="" />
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
