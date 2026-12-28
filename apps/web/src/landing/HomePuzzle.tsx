import { dailyPuzzle, FIRST_PUZZLE, puzzleDayName } from '@forkfall/engine';
import { useState } from 'react';
import { Link } from 'react-router';
import { PuzzleBoard } from '../game/Puzzle.tsx';
import { loadPuzzles, recordPuzzle } from '../lib/puzzleStore.ts';
import { utcDay } from '../lib/runStore.ts';

/** The game itself, on the landing page: a first puzzle for newcomers, the day's puzzle for everyone after that. */
export function HomePuzzle() {
  const [first, setFirst] = useState(() => !loadPuzzles().first);
  const [today] = useState(utcDay);
  if (first) {
    return (
      <PuzzleBoard key="first" puzzle={FIRST_PUZZLE} onSolved={(n) => recordPuzzle(null, n)}
        title={<h2>Win this turn</h2>}
        intro={<p>Their Treasury is down to 6, and a Guard blocks your attacks. You have two units, one card and one turn.</p>}
        solved={() => (
          <>
            <p><b>That’s a win.</b> A full duel starts at 25 Treasury and takes about five minutes.</p>
            <div><Link className="btn btn-lg btn-primary" to="/run">Play a full duel</Link><button className="btn btn-lg" onClick={() => setFirst(false)}>Today’s puzzle</button></div>
          </>
        )} />
    );
  }
  return (
    <PuzzleBoard key={today} puzzle={dailyPuzzle(today)} onSolved={(n) => recordPuzzle(today, n)}
      title={<h2>Today’s puzzle</h2>}
      intro={<p>One turn to bring their Treasury to&nbsp;0. {puzzleDayName(today)}’s puzzle is the same for everyone.</p>}
      solved={(tries) => (
        <>
          <p><b>{tries === 1 ? 'Solved on your first try.' : `Solved on try ${tries}.`}</b> The next one opens at midnight UTC. They get harder towards Sunday.</p>
          <div><Link className="btn btn-lg btn-primary" to="/run">Play today’s run</Link><Link className="btn btn-lg" to="/puzzle">This week’s puzzles</Link></div>
        </>
      )} />
  );
}
