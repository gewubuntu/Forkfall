import {
  applyAction, card, eventsFor, legalActions, puzzleState, puzzleStuck, puzzleWon, solve, viewFor,
  type Action, type GameEvent, type GameState, type Puzzle,
} from '@forkfall/engine';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { CardZoom } from '../components/CardZoom.tsx';
import { GameCard } from '../components/GameCard.tsx';
import { ArmedCard } from './Arena.tsx';
import { attackOf, forecastAttack } from './forecast.ts';
import { FxLayer } from './FxLayer.tsx';
import { RACE_COLOR, RACE_INFO, raceName } from './meta.ts';
import { sprite } from '../lib/art.ts';
import { useBoardPlay } from './useBoardPlay.ts';
import '../styles/puzzle.css';

const ME = 0, FOE = 1;

/** One turn to win: the match board cut down to what a puzzle needs, played on the real rules in the browser. */
export function PuzzleBoard({ puzzle, title, intro, onSolved, solved }: {
  puzzle: Puzzle; title: ReactNode; intro: ReactNode;
  /** Called once per solve with the tries it took. */
  onSolved: (tries: number) => void;
  /** What to say and offer once it's solved; takes the hand's place. */
  solved: (tries: number) => ReactNode;
}) {
  const start = useMemo(() => puzzleState(puzzle), [puzzle]);
  const [g, setG] = useState<GameState>(start);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [tries, setTries] = useState(1);
  const [tip, setTip] = useState<string | null>(null);
  const arena = useRef<HTMLDivElement>(null);

  const won = puzzleWon(g), stuck = puzzleStuck(g), left = Math.max(0, g.players[FOE].treasury);
  const legal = useMemo(() => legalActions(g, ME).filter((a) => a.type !== 'endTurn'), [g]);
  const view = useMemo(() => viewFor(g, ME), [g]);
  const act = (a: Action) => {
    const r = applyAction(g, ME, a);
    setEvents((e) => [...e, ...eventsFor(r.events, ME)]);
    setG(r.state);
    setTip(null);
    if (puzzleWon(r.state)) onSolved(tries);
  };
  const play = useBoardPlay({ view, legal, seat: ME, myTurn: !won && !stuck, turnKey: String(events.length), send: act, arena });
  const restart = () => { setG(start); setEvents([]); setTip(null); setTries((n) => n + 1); };
  const hint = () => {
    const next = solve(g)?.[0];
    if (!next) { setTip('This turn can’t win any more. Start over and try another order.'); return; }
    const name = (uid: number, seat: 0 | 1) => {
      const p = g.players[seat];
      return card((p.board.find((u) => u.uid === uid) ?? p.hand.find((h) => h.uid === uid))!.cardId).name;
    };
    const on = next.type === 'endTurn' || next.type === 'concede' || typeof next.target !== 'number' ? ''
      : ` on ${g.players[ME].board.some((u) => u.uid === next.target) ? 'your' : 'their'} ${name(next.target, g.players[ME].board.some((u) => u.uid === next.target) ? ME : FOE)}`;
    if (next.type === 'attack') setTip(next.target === 'treasury' ? `Attack the Treasury with ${name(next.attacker, ME)}.` : `Attack their ${name(next.target, FOE)} with ${name(next.attacker, ME)}.`);
    else if (next.type === 'play') setTip(`Play ${name(next.uid, ME)}${on}.`);
  };

  const attacker = play.sel?.kind === 'unit' ? view.players[ME].board.find((u) => u.uid === play.sel!.uid) : undefined;
  const aim = play.sel?.kind === 'unit' && play.targets.has('treasury');
  const me = view.players[ME], foe = view.players[FOE];
  return (
    <div className={`pz ${won ? 'won' : ''}`} style={{ ['--mine' as string]: RACE_COLOR[puzzle.race], ['--foe' as string]: RACE_COLOR[puzzle.foe] }}>
      <FxLayer events={events} seat={ME} arena={arena} races={[raceName(puzzle.race), raceName(puzzle.foe)]} />
      <div className="pz-head">{title}<div className="pz-intro">{intro}</div></div>

      <div className="pz-board" ref={arena} onClick={play.clear}>
        <div className="pz-row foe" aria-label="Their board">
          <div className="pz-corner">
            <img {...sprite(RACE_INFO[puzzle.foe].sprite)} alt="" />
            <button className={`treasury pz-treasury ${aim ? 'target' : ''}`} data-treasury={FOE} disabled={!aim} onClick={(e) => { e.stopPropagation(); play.clickTreasury(FOE); }}
              aria-label={`Their Treasury: ${left}${aim ? '. Attack it' : ''}`}>
              <span className="t-label">Treasury</span><span className="t-val">{left}</span>
            </button>
          </div>
          <div className="pz-units">
            {foe.board.map((u) => (
              <GameCard key={u.uid} size="board" cardId={u.cardId} unit={u} bonusAttack={attackOf(view, FOE, u) - u.attack} targetable={play.targets.has(u.uid)}
                forecast={attacker && play.targets.has(u.uid) ? forecastAttack(view, ME, attacker, u) : undefined}
                onClick={play.targets.has(u.uid) ? () => play.clickUnit(u.uid, FOE) : undefined} />
            ))}
          </div>
        </div>
        <div className="pz-row mine" aria-label="Your board">
          <div className="pz-corner"><img {...sprite(RACE_INFO[puzzle.race].sprite)} alt="" /></div>
          <div className="pz-units">
            {me.board.map((u) => (
              <GameCard key={u.uid} size="board" cardId={u.cardId} unit={u} bonusAttack={attackOf(view, ME, u) - u.attack} ready={!won && play.readyUnits.has(u.uid)}
                selected={play.sel?.kind === 'unit' && play.sel.uid === u.uid} targetable={play.targets.has(u.uid)} onClick={() => play.clickUnit(u.uid, ME)} />
            ))}
          </div>
        </div>
        {won ? <div className="pz-hand pz-solved" role="status" onClick={(e) => e.stopPropagation()}>{solved(tries)}</div> : (
          <div className="pz-hand">
            <div className="pz-corner pz-gas" aria-label={`Gas ${me.gas} of ${me.maxGas}`}>
              <span className="gas-pips" aria-hidden>{Array.from({ length: me.maxGas }, (_, i) => <i key={i} className={i < me.gas ? 'on' : 'spent'} />)}</span>
              <span>{me.gas} Gas</span>
            </div>
            <div className="pz-cards" aria-label="Your hand" style={{ ['--n' as string]: puzzle.hand.length }}>
              {view.hand.map((h) => (
                <GameCard key={h.uid} handUid={h.uid} cardId={h.cardId} cost={Math.max(0, card(h.cardId).cost - me.discount)} playable={play.playableHand.has(h.uid)}
                  dimmed={!play.playableHand.has(h.uid)} selected={play.sel?.kind === 'hand' && play.sel.uid === h.uid} onClick={() => play.clickHand(h.uid)} />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="pz-foot">
        {/* A picked-up card is read and played below the hand: over the board it would cover the units it can target. */}
        {!won && play.touch && play.armedHand && !tip && <ArmedCard play={play} />}
        {!won && !(play.touch && play.armedHand && !tip) && (
          <>
            <p className={`pz-tip ${stuck ? 'stuck' : ''}`} role="status">
              {tip ?? (stuck ? `Out of moves with ${left} Treasury left. Try another order.` : play.hint ?? (events.length ? `${left} Treasury to go.` : `${play.touch ? 'Tap' : 'Click'} a card or a unit to begin.`))}
            </p>
            <div className="pz-buttons">
              {!!events.length && <button className={`btn ${stuck ? 'btn-primary' : ''}`} onClick={restart}>Start over</button>}
              <button className="btn" onClick={hint}>Hint</button>
            </div>
          </>
        )}
      </div>
      {play.zoom !== null && <CardZoom cardId={play.zoom} onClose={() => play.setZoom(null)} />}
    </div>
  );
}
