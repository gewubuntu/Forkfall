import {
  applyAction, boon, chooseFork, createDuel, dailyRunSeed, duelTreasury, eventsFor, finishDuel, forkOffer, legalActions, randomHex32,
  RACES, resumeDuel, RUN_BOT, RUN_DUELS, RUN_YOU, runBotMove, runOpponent, runShareText, startRun, viewFor,
  type Action, type ApplyResult, type Race, type RunState, type Seat,
} from '@forkfall/engine';
import type { MatchSnapshot } from '@forkfall/sdk';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { MuteButton } from '../components/MuteButton.tsx';
import { RunPath } from '../components/RunPath.tsx';
import { ShareButton } from '../components/ShareButton.tsx';
import { Arena } from '../game/Arena.tsx';
import { Log, Preview } from '../game/Board.tsx';
import { FxLayer } from '../game/FxLayer.tsx';
import { RACE_COLOR, RACE_INFO, raceName } from '../game/meta.ts';
import { useBoardPlay } from '../game/useBoardPlay.ts';
import { sprite } from '../lib/art.ts';
import { timeLeft } from '../lib/format.ts';
import { useParticles } from '../lib/particles.ts';
import { clearRun, loadRun, loadStats, msToNextDay, recordResult, saveRun, utcDay, type SavedRun } from '../lib/runStore.ts';
import { sfx } from '../lib/sfx.ts';
import { COMPACT_QUERY, useMedia } from '../lib/useMedia.ts';
import '../styles/run.css';

const BOT_STEP_MS = 700;
/** The killing blow gets a moment on the board before the next screen. */
const OUTRO_MS = 1500;
const RACE_KEY = 'ff.run.race';
const savedRace = (): Race => { try { const r = localStorage.getItem(RACE_KEY) as Race; return RACES.includes(r) ? r : 'degens'; } catch { return 'degens'; } };

/** The landing page's characters link here with the race they stand for: the first pick, not one that outlasts the player's own. */
const askedRace = (): Race | undefined => { const r = new URLSearchParams(location.search).get('race') as Race; return RACES.includes(r) ? r : undefined; };

/** /run: Fork Run, entirely in the browser (no wallet, server or chain). See packages/engine/src/run.ts for the rules. */
export function Run() {
  const [saved, setSaved] = useState<SavedRun | null>(loadRun);
  const [playing, setPlaying] = useState(false);

  const update = (next: SavedRun) => {
    if (next.run.phase === 'lost' || next.run.phase === 'cleared') { recordResult(next); clearRun(); } else saveRun(next);
    setSaved(next);
  };
  const begin = (race: Race, day: string | null) => {
    try { localStorage.setItem(RACE_KEY, race); } catch { /* ignore */ }
    update({ day, run: startRun(day ? dailyRunSeed(day) : randomHex32(), race), moves: [] });
    setPlaying(true);
  };

  if (!saved || !playing) {
    const open = saved && (saved.run.phase === 'duel' || saved.run.phase === 'fork') ? saved : null;
    return <Lobby open={open} onStart={begin} onContinue={() => setPlaying(true)} onGiveUp={() => { update({ ...open!, run: { ...open!.run, phase: 'lost' } }); setSaved(null); }} />;
  }
  const { run, day } = saved;
  if (run.phase === 'duel') {
    return (
      <Duel key={`${run.seed}-${run.wins}`} saved={saved} onMoves={(moves) => saveRun({ ...saved, moves })}
        onEnd={(g) => update({ day, run: finishDuel(run, g), moves: [] })} onLeave={() => { setSaved(loadRun()); setPlaying(false); }} />
    );
  }
  if (run.phase === 'fork') return <Fork run={run} onChoose={(side) => update({ day, run: chooseFork(run, side), moves: [] })} />;
  return <RunOver saved={saved} onAgain={() => begin(run.race, null)} onLobby={() => { setSaved(null); setPlaying(false); }} />;
}

// ─── Lobby ───────────────────────────────────────────────────────────────────
function Lobby({ open, onStart, onContinue, onGiveUp }: {
  open: SavedRun | null; onStart: (race: Race, day: string | null) => void; onContinue: () => void; onGiveUp: () => void;
}) {
  const [race, setRace] = useState<Race>(() => open?.run.race ?? askedRace() ?? savedRace());
  useEffect(() => { if (location.search) history.replaceState(history.state, '', location.pathname); }, []);
  const [asking, setAsking] = useState(false);
  const stats = loadStats();
  // A lobby left open overnight turns to the new day's run.
  const [, nextDay] = useState(0);
  useEffect(() => { const t = setTimeout(() => nextDay((n) => n + 1), msToNextDay() + 50); return () => clearTimeout(t); });
  const today = utcDay();
  const done = stats.daily[today];
  return (
    <div className="page run-lobby" style={{ ['--rc' as string]: RACE_COLOR[race] }}>
      <header className="run-head">
        <img {...sprite(RACE_INFO[race].sprite)} alt="" />
        <p className="run-kicker">Solo · no wallet needed</p>
        <h1>Fork Run</h1>
        <p className="lead">Win a duel, pick a power-up at the fork, face someone tougher. One loss ends the run. Can you beat all {RUN_DUELS}?</p>
      </header>

      {open ? (
        <section className="panel run-open" aria-label="Run in progress">
          <Ladder run={open.run} />
          <p><b>{open.day ? 'Daily Run' : 'Free run'}</b> as {raceName(open.run.race)}: {open.run.wins} won, duel {open.run.wins + 1} of {RUN_DUELS} is next.</p>
          <div className="row">
            <button className="btn btn-primary btn-lg" onClick={onContinue}>Continue run</button>
            {asking
              ? <button className="btn btn-lg btn-danger-solid" onClick={onGiveUp}>End it at {open.run.wins}?</button>
              : <button className="btn btn-lg btn-ghost" onClick={() => setAsking(true)}>Give up</button>}
          </div>
        </section>
      ) : (
        <>
          <h2 className="sub">Pick your race</h2>
          <div className="race-pick" role="radiogroup" aria-label="Your race">
            {RACES.map((r) => (
              <button key={r} role="radio" aria-checked={race === r} className={`race-opt ${race === r ? 'on' : ''}`} style={{ ['--rc' as string]: RACE_COLOR[r] }} onClick={() => setRace(r)}>
                <img {...sprite(RACE_INFO[r].sprite)} alt="" />
                <span className="ro-text"><b>{raceName(r)}</b><small>{RACE_INFO[r].style}</small></span>
              </button>
            ))}
          </div>
          <div className="run-start">
            {done ? (
              <div className="panel run-done">
                <div><b>Today’s Daily Run: {done.wins} of {RUN_DUELS}{done.cleared ? ' 🏆' : ''}</b><span className="muted">A new one opens in {timeLeft(msToNextDay())}.</span></div>
                <ShareButton path="/run" text={runShareText({ seed: '', boons: [], ...done, phase: done.cleared ? 'cleared' : 'lost' }, `Daily Run ${today}`)} />
              </div>
            ) : (
              <button className="btn btn-primary btn-lg" onClick={() => onStart(race, utcDay())}>Play today’s run</button>
            )}
            <button className={`btn btn-lg ${done ? 'btn-primary' : ''}`} onClick={() => onStart(race, null)}>Free run</button>
          </div>
          <p className="muted small">The Daily Run has the same opponents and forks for everyone, and one try a day. Free runs are random and unlimited.</p>
          {!done && <section className="run-today" aria-label="Today’s opponents"><h2>Waiting for you today</h2><RunPath seed={dailyRunSeed(today)} /></section>}
        </>
      )}

      {stats.runs > 0 && (
        <dl className="run-stats">
          <div><dt>Best run</dt><dd>{stats.best}<span className="muted">/{RUN_DUELS}</span></dd></div>
          <div><dt>Cleared</dt><dd>{stats.cleared}</dd></div>
          <div><dt>Runs</dt><dd>{stats.runs}</dd></div>
        </dl>
      )}
      <p className="muted small">New to Forkfall? <Link to="/learn/basics">Learn the basics in 3 minutes</Link>. Runs are for fun: they don’t earn Scrap, packs or rating.</p>
    </div>
  );
}

/** The seven duels as a path that bends left or right at each fork taken. */
function Ladder({ run }: { run: RunState }) {
  const lost = run.phase === 'lost';
  return (
    <ol className="run-ladder" aria-label={`${run.wins} of ${RUN_DUELS} duels won`}>
      {Array.from({ length: RUN_DUELS }, (_, i) => (
        <li key={i} className={i < run.wins ? 'won' : i === run.wins ? (lost ? 'lost' : 'now') : ''} data-side={run.path[i]}>
          <span>{i < run.wins ? '✓' : i === run.wins && lost ? '✕' : i + 1}</span>
        </li>
      ))}
    </ol>
  );
}

// ─── Duel ────────────────────────────────────────────────────────────────────
function Duel({ saved, onMoves, onEnd, onLeave }: {
  saved: SavedRun; onMoves: (m: SavedRun['moves']) => void; onEnd: (g: ApplyResult['state']) => void; onLeave: () => void;
}) {
  const { run } = saved;
  const foe = runOpponent(run.seed, run.wins);
  const start = useMemo(() => {
    const back = saved.moves.length ? resumeDuel(run, saved.moves) : null;
    // Saved under older rules and no longer replayable: the duel starts over rather than the run ending.
    return back ? { ...back, moves: saved.moves } : { ...createDuel(run), moves: [] as SavedRun['moves'] };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by duel: only the first render's save matters
  }, []);
  const [g, setG] = useState(start.state);
  const [events, setEvents] = useState(() => eventsFor(start.events, RUN_YOU));
  const moves = useRef(start.moves);
  const arena = useRef<HTMLDivElement>(null);
  const compact = useMedia(COMPACT_QUERY);
  const [preview, setPreview] = useState<number | null>(null);
  const [askEnd, setAskEnd] = useState(false);

  // Phones give the header's space to the board, as in a match (App and LessonShell set this by path; a run is only
  // a board while a duel is on).
  useEffect(() => {
    document.documentElement.classList.add('in-match');
    window.scrollTo(0, 0);
    return () => document.documentElement.classList.remove('in-match');
  }, []);

  const act = (seat: Seat, action: Action) => {
    const r = applyAction(g, seat, action);
    moves.current = [...moves.current, { seat, action }];
    onMoves(moves.current);
    setEvents((e) => [...e, ...eventsFor(r.events, RUN_YOU)]);
    setG(r.state);
    setAskEnd(false);
  };

  useEffect(() => {
    if (g.status === 'ended') { const t = setTimeout(() => onEnd(g), OUTRO_MS); return () => clearTimeout(t); }
    if (g.active !== RUN_BOT) return;
    const t = setTimeout(() => act(RUN_BOT, runBotMove(g, run.wins)), BOT_STEP_MS);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one step per state
  }, [g]);

  const myTurn = g.status === 'active' && g.active === RUN_YOU;
  const legal = useMemo(() => (myTurn ? legalActions(g, RUN_YOU) : []), [g, myTurn]);
  const snap = useMemo<MatchSnapshot>(() => ({
    matchId: g.matchId as `0x${string}`, phase: g.status, mode: 'casual', seat: RUN_YOU,
    players: g.players.map((p) => ({ address: p.address, race: p.race, agent: false })),
    view: viewFor(g, RUN_YOU), legalActions: legal, seq: moves.current.length, head: '0x', clock: null, eventCount: 0,
  }), [g, legal]);
  const play = useBoardPlay({ view: snap.view, legal, seat: RUN_YOU, myTurn, turnKey: String(moves.current.length), send: (a) => act(RUN_YOU, a), arena });
  useEffect(() => { if (!askEnd) return; const t = setTimeout(() => setAskEnd(false), 3000); return () => clearTimeout(t); }, [askEnd]);
  const end = () => { if (play.touch && play.movesLeft && !askEnd) setAskEnd(true); else act(RUN_YOU, { type: 'endTurn' }); };

  return (
    <div className={`match run-duel ${myTurn ? 'my-turn' : ''} ${compact ? 'compact' : ''}`}>
      <FxLayer events={events} seat={RUN_YOU} arena={arena} races={[raceName(run.race), raceName(foe.race)]} />
      <Arena s={snap} legal={legal} play={play} hits={NO_HITS} arena={arena} onHover={setPreview} turnbar={(
        <div className="turnbar" onClick={(e) => e.stopPropagation()}>
          <button className="btn btn-ghost icon-only tb-menu-btn" onClick={onLeave} aria-label="Leave the board (your run is saved)">‹</button>
          <div className="tb-left">
            <span className={`turn-pill ${myTurn ? 'mine' : ''}`}>{g.status === 'ended' ? (g.winner === RUN_YOU ? 'Duel won' : 'Run over') : myTurn ? 'Your turn' : 'Their turn'}</span>
            <span className="muted small">Duel {run.wins + 1} of {RUN_DUELS} · {foe.name}</span>
          </div>
          <span className={`hint-inline ${play.hint ? 'on' : ''}`} role="status">{play.hint ?? ''}</span>
          <div className="tb-right">
            <MuteButton />
            {myTurn && <button className={`btn btn-primary end-turn ${askEnd ? 'confirm' : ''}`} onClick={end}>{askEnd ? 'Tap again to end' : 'End turn'}</button>}
          </div>
        </div>
      )} />
      <aside className="sidebar">
        <Preview cardId={preview ?? play.armedHand?.cardId ?? null} />
        <Log events={events} seat={RUN_YOU} races={[run.race, foe.race]} />
      </aside>
    </div>
  );
}
const NO_HITS = new Set<string>();

// ─── Fork: one of two power-ups ──────────────────────────────────────────────
function Fork({ run, onChoose }: { run: RunState; onChoose: (side: 0 | 1) => void }) {
  const offer = forkOffer(run);
  const next = runOpponent(run.seed, run.wins);
  const [picked, setPicked] = useState<0 | 1 | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, []);
  useEffect(() => {
    if (picked === null) return;
    sfx.predict(true);
    const t = setTimeout(() => onChoose(picked), 550);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once per pick
  }, [picked]);
  return (
    <div className="run-fork">
      <Ladder run={run} />
      <h1>Duel won. Pick your fork.</h1>
      <div className={`fork-options ${picked !== null ? 'chosen' : ''}`}>
        {offer.map((id, i) => {
          const b = boon(id);
          return (
            <button key={id} className={`fork-option ${i === 0 ? 'left' : 'right'} ${picked === i ? 'on' : ''}`} disabled={picked !== null} onClick={() => setPicked(i as 0 | 1)}>
              <img {...sprite(b.sprite)} alt="" />
              <b>{b.name}</b>
              <span>{b.text}</span>
            </button>
          );
        })}
      </div>
      <p className="fork-next" style={{ ['--rc' as string]: RACE_COLOR[next.race] }}>
        <img {...sprite(RACE_INFO[next.race].sprite)} alt="" />
        <span>Next: <b>{next.name}</b>, {raceName(next.race)}, {duelTreasury(run)[1]} Treasury{next.boons.length ? `, with ${next.boons.map((id) => boon(id).name).join(', ')}` : ''}</span>
      </p>
      {run.boons.length > 0 && <p className="muted small">You have: {run.boons.map((id) => boon(id).name).join(', ')}</p>}
    </div>
  );
}

// ─── The end of a run ────────────────────────────────────────────────────────
function RunOver({ saved, onAgain, onLobby }: { saved: SavedRun; onAgain: () => void; onLobby: () => void }) {
  const { run, day } = saved;
  const cleared = run.phase === 'cleared';
  const { ref, burst } = useParticles();
  useEffect(() => {
    window.scrollTo(0, 0);
    if (!cleared || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const ts = [0, 1, 2, 3, 4].map((i) => setTimeout(() => burst(innerWidth * (0.2 + 0.15 * i), innerHeight * 0.3, ['#ff7ad9', '#67e8f9', '#b6f23c', '#fde68a'], 70, 11), 200 + i * 180));
    return () => ts.forEach(clearTimeout);
  }, [cleared, burst]);
  const foe = runOpponent(run.seed, Math.min(run.wins, RUN_DUELS - 1));
  return (
    <div className="run-fork run-over">
      <canvas ref={ref} className="particles" aria-hidden />
      <img className="run-hero" {...sprite(RACE_INFO[cleared ? run.race : foe.race].sprite)} alt="" />
      <h1>{cleared ? 'You beat the Hard Fork!' : `${run.wins} of ${RUN_DUELS} won`}</h1>
      <p className="lead">{cleared ? `All ${RUN_DUELS} duels, one Treasury to protect. That’s the whole ladder.` : `${foe.name} stopped you in duel ${run.wins + 1}.`}</p>
      <Ladder run={run} />
      {run.boons.length > 0 && <p className="muted small">Your build: {run.boons.map((id) => boon(id).name).join(', ')}</p>}
      <div className="run-actions">
        <button className="btn btn-primary btn-lg" onClick={onAgain}>Run it back</button>
        <ShareButton path="/run" text={runShareText(run, day ? `Daily Run ${day}` : 'Fork Run')} />
      </div>
      <p className="small"><button className="link" onClick={onLobby}>Change race</button> · <Link to="/play">Play real opponents</Link></p>
    </div>
  );
}
