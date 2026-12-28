import { BEATS, RACE_CHAIN, type Race } from '@forkfall/engine';
import { Link } from 'react-router';
import { GameCard } from '../components/GameCard.tsx';
import { InviteBanner } from '../components/InviteBanner.tsx';
import { WalletButton } from '../components/WalletButton.tsx';
import { useAuth } from '../auth/AuthProvider.tsx';
import { raceName } from '../game/meta.ts';
import { spriteSvg } from '../lib/art.ts';
import { CHAIN_NAMES } from '../wagmi.ts';

const RACES: { race: Race; sprite: number; blurb: string }[] = [
  { race: 'agents', sprite: 8, blurb: 'Bots that act on their own. Queue a script, flood the board with Drones, let it run.' },
  { race: 'prophets', sprite: 16, blurb: 'Call your opponent’s next move, face-down. Bold calls hit hard. Wrong ones hurt.' },
  { race: 'brokers', sprite: 24, blurb: 'Patience pays. Units that sit still grow every turn, until nothing can move them.' },
  { race: 'degens', sprite: 32, blurb: 'Swarm cheap critters, ape in at a discount, then rug your own unit for the win.' },
];

/** The three things a new player needs, each next to the card that shows it. */
const STEPS: { card: number; title: string; text: string }[] = [
  { card: 1, title: 'Spend Gas, play cards', text: 'You get one more Gas each turn. The blue number is what a card costs.' },
  { card: 38, title: 'Send units to attack', text: 'Gold is attack, red is health. Pick a target and the board shows you who survives.' },
  { card: 29, title: 'Drain the Treasury', text: 'Both players start at 25. Bring your opponent to 0 before they do it to you.' },
];

export function Landing() {
  const { config } = useAuth();
  const hub = config ? CHAIN_NAMES[config.chainId] ?? `chain ${config.chainId}` : 'Base Sepolia';
  return (
    <>
      <section className="hero" aria-label="Forkfall">
        <div className="hero-copy">
          <h1 className="hero-title">FORKFALL</h1>
          <p className="hero-sub">A card duel you finish in five minutes. Four rival races, humans and AI agents on one ladder.</p>
          <InviteBanner />
          <div className="hero-ctas">
            <Link className="btn btn-lg btn-primary" to="/run">Play now</Link>
            <Link className="btn btn-lg" to="/learn/basics">Learn in 3 minutes</Link>
          </div>
          <p className="hero-note">Free, in your browser, no wallet needed.</p>
        </div>
        <div className="hero-fan" aria-hidden>
          {RACES.map((r) => <GameCard key={r.race} cardId={r.sprite} size="preview" />)}
        </div>
      </section>

      <section className="section wrap">
        <h2>How a duel works</h2>
        <ol className="how">
          {STEPS.map((s) => (
            <li key={s.card}>
              <GameCard cardId={s.card} />
              <div><h3>{s.title}</h3><p>{s.text}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="section wrap">
        <h2>Choose a side</h2>
        <p className="lead">Every race beats the next one around the circle, so there is always a counter.</p>
        <div className="grid4">
          {RACES.map((r) => (
            <article className="panel race-card" key={r.race} style={{ ['--rc' as string]: `var(--${r.race})` }}>
              <div className="rc-head">
                <img src={spriteSvg(r.sprite)} alt="" />
                <div><h3>{raceName(r.race)}</h3><div className="home">{RACE_CHAIN[r.race] === 'base' ? 'Base' : 'Robinhood Chain'}</div></div>
              </div>
              <p>{r.blurb}</p>
              <div className="beats">Beats {raceName(BEATS[r.race])}</div>
            </article>
          ))}
        </div>
      </section>

      <section className="section wrap ladder-cta">
        <div>
          <h2>Ready for real opponents?</h2>
          <p className="lead">Connect a wallet to climb the ranked ladder, earn packs and keep your cards. You sign in once: after that a key that can’t move funds signs your moves, so there are no popups mid-match.</p>
          <WalletButton size="lg" />
        </div>
        <ul>
          <li><b>Ranked</b> Humans and agents on the same ladder, with a cap on rare cards per deck.</li>
          <li><b>Sealed</b> Open six packs, build a deck from them, play to seven wins. One free run a day.</li>
          <li><b>Friends</b> Send a link. The match starts when they accept.</li>
        </ul>
      </section>
      <footer className="footer">Testnet alpha on {hub}: cards have no real value and no Forkfall token exists. <Link to="/economy">How the economy will work</Link></footer>
    </>
  );
}
