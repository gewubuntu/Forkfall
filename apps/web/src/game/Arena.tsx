import { card, PREDICTION_LABELS, PREDICTION_TIERS, type Action, type PredictionCondition, type Seat, type UnitState } from '@forkfall/engine';
import type { MatchSnapshot } from '@forkfall/sdk';
import type { ReactNode, RefObject } from 'react';
import { CardZoom } from '../components/CardZoom.tsx';
import { GameCard } from '../components/GameCard.tsx';
import { Dialog, Side } from './Board.tsx';
import { apeCost, attackOf, forecastAttack, lethalNow } from './forecast.ts';
import type { BoardPlay, PlayAction } from './useBoardPlay.ts';

/**
 * The playable board: both sides, the turn bar between them and your hand, plus the choices a card can ask for.
 * Shared by the live match and Fork Run. No wallet or auth code in here (light.html loads it too).
 */
export function Arena({ s, legal, play, hits, sending, arena, onHover, turnbar }: {
  s: MatchSnapshot; legal: Action[]; play: BoardPlay; hits: Set<string>; sending?: boolean;
  arena: RefObject<HTMLDivElement | null>; onHover: (cardId: number | null) => void; turnbar: ReactNode;
}) {
  const v = s.view!;
  const seat = s.seat;
  const me = (seat ?? 0) as Seat;
  const op = (1 - me) as Seat;
  const { sel, targets, readyUnits, playableHand, choice } = play;
  const attacker = sel?.kind === 'unit' ? v.players[me].board.find((u) => u.uid === sel.uid) : undefined;
  const lethal = seat !== null && lethalNow(v, me, readyUnits);
  const swarmBonus = (side: Seat, u: UnitState) => attackOf(v, side, u) - u.attack;
  const handCard = (uid: number) => card(v.hand.find((h) => h.uid === uid)!.cardId);
  const costOf = (uid: number) => Math.max(0, handCard(uid).cost - v.players[me].discount);

  return (
    <>
      <div className="arena" ref={arena} onClick={play.clear}>
        <Side s={s} side={op} isMe={false} hits={hits} lethal={lethal}
          onTreasury={() => play.clickTreasury(op)} treasuryTarget={sel?.kind === 'unit' && targets.has('treasury')}>
          <div className="lane" aria-label="Opponent board">
            {v.players[op].board.length === 0 && <span className="lane-empty">No units</span>}
            {v.players[op].board.map((u) => (
              <GameCard key={u.uid} size="board" cardId={u.cardId} unit={u} bonusAttack={swarmBonus(op, u)}
                targetable={targets.has(u.uid)} hit={hits.has(String(u.uid))}
                forecast={attacker && targets.has(u.uid) ? forecastAttack(v, me, attacker, u) : undefined}
                onClick={targets.has(u.uid) ? () => play.clickUnit(u.uid, op) : undefined} onHover={onHover} />
            ))}
          </div>
        </Side>

        {turnbar}

        <Side s={s} side={me} isMe={seat !== null} hits={hits}>
          <div className="lane" aria-label={seat !== null ? 'Your board' : 'Board'}>
            {v.players[me].board.length === 0 && <span className="lane-empty">{seat !== null ? 'Play units from your hand' : 'No units'}</span>}
            {v.players[me].board.map((u) => (
              <GameCard key={u.uid} size="board" cardId={u.cardId} unit={u} bonusAttack={swarmBonus(me, u)}
                ready={readyUnits.has(u.uid)} selected={sel?.kind === 'unit' && sel.uid === u.uid}
                targetable={targets.has(u.uid)} hit={hits.has(String(u.uid))}
                onClick={seat !== null ? () => play.clickUnit(u.uid, me) : undefined} onHover={onHover} />
            ))}
          </div>
        </Side>

        {seat !== null && (
          // The picked-up card's bar sits outside .hand: a scrolling hand (wider touch screens) would clip it.
          <div className="hand-wrap">
            <ArmedCard play={play} sending={sending} />
            <div className="hand" aria-label="Your hand" style={{ ['--n' as string]: Math.max(1, v.hand.length) }}>
              {v.hand.map((h) => (
                <GameCard key={h.uid} handUid={h.uid} cardId={h.cardId} cost={costOf(h.uid)}
                  playable={playableHand.has(h.uid)} dimmed={v.active === seat && s.phase === 'active' && !playableHand.has(h.uid)}
                  selected={sel?.kind === 'hand' && sel.uid === h.uid}
                  onClick={() => play.clickHand(h.uid)} onHover={onHover} />
              ))}
              {v.hand.length === 0 && <span className="lane-empty">Your hand is empty</span>}
            </div>
          </div>
        )}
      </div>

      {choice?.kind === 'ape' && (
        <Dialog title="Ape in?" onClose={play.closeChoice}>
          <p className="muted">Ape plays {handCard(choice.uid).name} for 2 less Gas, with a random downside: lose 2 Treasury, discard a random card, or the unit enters with −1 health.</p>
          <div className="choice-list">
            <button className="choice" onClick={() => play.continuePlay(choice.uid, false)}><b>Play normally</b><span>{costOf(choice.uid)} Gas</span></button>
            <button className="choice ape" onClick={() => play.continuePlay(choice.uid, true)}><b>Ape in</b><span>{apeCost(costOf(choice.uid))} Gas · random downside</span></button>
          </div>
        </Dialog>
      )}
      {choice?.kind === 'prediction' && (
        <Dialog title="Foresee" onClose={play.closeChoice}>
          <p className="muted">What will your opponent do on their next turn? It stays face-down until it resolves. Bolder calls pay more; wrong calls backfire.</p>
          <div className="choice-list">
            {legal.filter((a): a is PlayAction => a.type === 'play' && a.uid === choice.uid && !!a.ape === !!choice.ape && !!a.condition).map((a) => (
              <button key={a.condition} className="choice" onClick={() => play.send(a)}>
                <b>{PREDICTION_LABELS[a.condition as PredictionCondition]}</b>
                <span className="tier">{'◆'.repeat(PREDICTION_TIERS[a.condition as PredictionCondition])} Odds tier {PREDICTION_TIERS[a.condition as PredictionCondition]}</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {play.zoom !== null && <CardZoom cardId={play.zoom} onClose={() => play.setZoom(null)} />}
    </>
  );
}

/** Touch screens: the picked-up hand card's text at a readable size, and the button that plays it. */
export function ArmedCard({ play, sending }: { play: BoardPlay; sending?: boolean }) {
  const h = play.armedHand;
  if (!play.touch || !h) return null;
  const c = card(h.cardId);
  return (
    <div className="armed" role="status" onClick={(e) => e.stopPropagation()}>
      <div className="armed-text"><b>{c.name}</b><span>{c.text}</span></div>
      <button className="btn btn-ghost icon-only" onClick={() => play.setZoom(h.cardId)} aria-label="Card details">ⓘ</button>
      {play.needsTarget
        ? <span className="armed-hint">Tap a glowing target</span>
        : <button className="btn btn-primary" onClick={() => play.commitHand(h.uid)} disabled={sending}>Play</button>}
    </div>
  );
}
