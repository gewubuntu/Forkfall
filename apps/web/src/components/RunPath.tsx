import { RUN_DUELS, runOpponent, type Race } from '@forkfall/engine';
import { RACE_COLOR, raceName } from '../game/meta.ts';
import { sprite } from '../lib/art.ts';
import '../styles/run-path.css';

/** Each race's own units, smallest to largest, ending in its Legendary. */
export const ARMY: Record<Race, readonly number[]> = {
  agents: [1000, 58, 1, 71, 8],
  prophets: [50, 10, 53, 100, 16],
  brokers: [106, 17, 111, 117, 24],
  degens: [25, 27, 26, 30, 32],
};

/** A Fork Run's seven opponents as a staircase, each a step higher than the last. */
export function RunPath({ seed }: { seed: string }) {
  return (
    <ol className="run-path">
      {Array.from({ length: RUN_DUELS }, (_, i) => {
        const f = runOpponent(seed, i);
        return (
          <li key={i} style={{ ['--rc' as string]: RACE_COLOR[f.race], ['--n' as string]: i, ['--t' as string]: f.treasury }}>
            {/* The same race comes back later in a run: with a bigger unit. */}
            <img {...sprite(ARMY[f.race][i < 4 ? 2 : i < RUN_DUELS - 1 ? 3 : 4])} alt="" />
            <div><b>{f.name}</b><span>{raceName(f.race)}<i>, </i><br />{f.treasury} Treasury</span></div>
          </li>
        );
      })}
    </ol>
  );
}
