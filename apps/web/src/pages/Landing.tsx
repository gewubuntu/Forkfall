import { boon, dailyRunSeed, forkOffer, startRun, type Race } from '@forkfall/engine';
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { InviteBanner } from '../components/InviteBanner.tsx';
import { ARMY, RunPath } from '../components/RunPath.tsx';
import { RACE_COLOR, raceName } from '../game/meta.ts';
import { HeroCopy } from '../landing/HeroCopy.tsx';
import { Scene } from '../landing/Scene.tsx';
import { sprite } from '../lib/art.ts';
import { timeLeft } from '../lib/format.ts';
import { msToNextDay, utcDay } from '../lib/runStore.ts';
import '../landing/landing.css';

const HomePuzzle = lazy(() => import('../landing/HomePuzzle.tsx').then((m) => ({ default: m.HomePuzzle })));

const RACES: { race: Race; line: string }[] = [
  { race: 'agents', line: 'Write the script, flood the board with Drones, and let it run.' },
  { race: 'prophets', line: 'Call your opponent’s next move, face-down. Being right hurts them. Being wrong hurts you.' },
  { race: 'brokers', line: 'Sit still and grow. Every turn you hold, your units get bigger.' },
  { race: 'degens', line: 'Swarm with cheap critters, ape in, then rug your own unit for the win.' },
];

/** The public front page: no wallet, no sign-in, no server. `onConnect` is what "Connect wallet" does. */
export function Landing({ onConnect }: { onConnect: () => void }) {
  return (
    <div className="landing">
      <section className="hero" aria-label="Forkfall">
        <Scene />
        <HeroCopy><InviteBanner /></HeroCopy>
      </section>

      <section className="l-puzzle">
        <div className="wrap"><Suspense fallback={<div className="l-puzzle-wait" />}><HomePuzzle /></Suspense></div>
      </section>

      <section className="l-races" aria-label="The four races">
        {RACES.map((r) => (
          <Link key={r.race} to={`/run?race=${r.race}`} className={`l-race ${r.race}`} style={{ ['--rc' as string]: RACE_COLOR[r.race] }}>
            <div className="wrap">
              <div className="l-race-text">
                <h2>{raceName(r.race)}</h2>
                <p>{r.line}</p>
              </div>
              <div className="l-army" aria-hidden>
                {ARMY[r.race].map((id, i) => <img key={id} {...sprite(id, { ['--i' as string]: i })} alt="" />)}
              </div>
            </div>
          </Link>
        ))}
      </section>

      <TodaysRun />

      <section className="l-real wrap">
        <div>
          <h2>Then take on real players</h2>
          <p>Connect a wallet to keep your cards, climb and earn packs. You sign once. After that a key that can’t move funds signs your moves, so nothing pops up mid-match.</p>
          <button className="btn btn-lg btn-primary" onClick={onConnect}>Connect wallet</button>
        </div>
        <dl>
          <div><dt>Ranked</dt><dd>People and AI agents on one ladder. A cap on rare cards keeps decks fair.</dd></div>
          <div><dt>Sealed</dt><dd>Open six packs, build a deck from them, play to seven wins. One free run a day.</dd></div>
          <div><dt>Friends</dt><dd>Send a link. The match starts when they accept.</dd></div>
        </dl>
      </section>

      <footer className="l-footer">
        <div className="wrap">
          <nav aria-label="More">
            <Link to="/run">Fork Run</Link><Link to="/puzzle">Daily puzzle</Link><Link to="/learn">Lessons</Link><Link to="/economy">Economy</Link><Link to="/metrics">Alpha numbers</Link>
          </nav>
          <p>Forkfall is a testnet alpha. Cards have no real value, and no Forkfall token exists.</p>
        </div>
      </footer>
    </div>
  );
}

/** The day's Fork Run as the path it is: seven opponents, and the first fork with its two real power-ups. */
function TodaysRun() {
  const [day] = useState(utcDay);
  const seed = dailyRunSeed(day);
  const offer = forkOffer({ ...startRun(seed, 'agents'), wins: 1 }).map(boon);
  return (
    <section className="l-run">
      <div className="wrap">
        <h2>Today’s run</h2>
        <p className="l-run-lead">Seven duels, each harder than the last. Pick a power-up after every win. One loss ends the run, and everyone gets the same one today.</p>
        <RunPath seed={seed} />
        <div className="l-run-foot">
          <p>First fork today: <b className="left">{offer[0].name}</b> or <b className="right">{offer[1].name}</b>.</p>
          <Link className="btn btn-lg btn-primary" to="/run">Start today’s run</Link>
          <span>A new one opens in {timeLeft(msToNextDay())}.</span>
        </div>
      </div>
    </section>
  );
}
