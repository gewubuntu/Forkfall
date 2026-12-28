import { dailyPuzzle, puzzleDayName, puzzleLevel, puzzleShareText, puzzleWeek } from '@forkfall/engine';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ShareButton } from '../components/ShareButton.tsx';
import { PuzzleBoard } from '../game/Puzzle.tsx';
import { timeLeft } from '../lib/format.ts';
import { loadPuzzles, recordPuzzle } from '../lib/puzzleStore.ts';
import { msToNextDay, utcDay } from '../lib/runStore.ts';

/** /puzzle: the day's puzzle, and the days of this week that have already opened. Entirely in the browser. */
export function Puzzle() {
  // A page left open overnight gets the new day's puzzle in its week, without dropping the board being played.
  const [today, setToday] = useState(utcDay);
  useEffect(() => { const t = setTimeout(() => setToday(utcDay()), msToNextDay() + 50); return () => clearTimeout(t); });
  const [day, setDay] = useState(today);
  const [stats, setStats] = useState(loadPuzzles);
  const solvedDays = Object.keys(stats.days).length;
  const isToday = day === today;
  return (
    <div className="page pz-page">
      <PuzzleBoard key={day} puzzle={dailyPuzzle(day)} onSolved={(n) => setStats(recordPuzzle(day, n))}
        title={<h1>{isToday ? 'Today’s puzzle' : `${puzzleDayName(day)}’s puzzle`}</h1>}
        intro={(
          <>
            <p>One turn to bring their Treasury to&nbsp;0. Everyone gets the same board, and the week gets harder towards Sunday.</p>
            <Week today={today} day={day} solved={stats.days} onPick={setDay} />
          </>
        )}
        solved={(tries) => (
          <>
            <p><b>{tries === 1 ? 'Solved on your first try.' : `Solved on try ${tries}.`}</b> {solvedDays === 1 ? 'That’s your first daily puzzle.' : `That’s ${solvedDays} daily puzzles so far.`} The next one opens in {timeLeft(msToNextDay())}.</p>
            <div>
              <ShareButton path="/puzzle" text={puzzleShareText(day, stats.days[day] ?? tries)} />
              <Link className="btn btn-lg btn-primary" to="/run">Play today’s run</Link>
            </div>
          </>
        )} />
    </div>
  );
}

function Week({ today, day, solved, onPick }: { today: string; day: string; solved: Record<string, number>; onPick: (day: string) => void }) {
  return (
    <div className="pz-week" role="group" aria-label="This week’s puzzles">
      {puzzleWeek(today).map((d) => {
        const name = puzzleDayName(d), closed = d > today, done = !!solved[d];
        return (
          <button key={d} aria-pressed={d === day} disabled={closed} className={done ? 'done' : ''} onClick={() => onPick(d)}
            aria-label={`${name}, difficulty ${puzzleLevel(d)} of 7${closed ? ', not open yet' : done ? ', solved' : ''}`}>
            <span className="pz-level" aria-hidden style={{ height: 6 + puzzleLevel(d) * 4 }} />
            <span aria-hidden>{name.slice(0, 2)}</span>
          </button>
        );
      })}
    </div>
  );
}
