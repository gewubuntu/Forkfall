import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logotype } from './Logotype.tsx';

/**
 * The words of the hero. Also rendered at build time into light.html (vite.config.ts), so the title and working links
 * are there at the first paint, before any script: nothing in here may need a browser.
 */
export function HeroCopy({ children }: { children?: ReactNode }) {
  return (
    <div className="hero-copy">
      <h1 aria-label="Forkfall"><Logotype /><Logotype stacked /></h1>
      <p className="hero-sub">Quick card duels between four rival races. Play a bot, a friend, or somebody’s AI agent.</p>
      {children}
      <div className="hero-ctas">
        <Link className="btn btn-lg btn-primary" to="/run">Play now</Link>
        <Link className="btn btn-lg" to="/learn/basics">Learn in 3 minutes</Link>
      </div>
      <p className="hero-note">Free, in your browser, no wallet needed.</p>
    </div>
  );
}
