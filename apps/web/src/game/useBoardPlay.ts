import { card, type Action, type PlayerView, type Seat } from '@forkfall/engine';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useTouch } from '../lib/useMedia.ts';
import { useBoardGestures, type DragSource, type DropTarget } from './gestures.ts';

export type PlayAction = Extract<Action, { type: 'play' }>;
type Selection = { kind: 'hand' | 'unit'; uid: number } | null;
type Choice = { kind: 'ape' | 'prediction'; uid: number; ape?: boolean } | null;

/**
 * How a player turns clicks, taps and drags into legal moves: picking up a card, choosing targets, the Ape and
 * prediction choices. Shared by the live match and Fork Run, so both handle the same way. It never decides what is
 * legal: `legal` comes from the referee or the engine, and `send` gets one of those actions back.
 */
export function useBoardPlay({ view, legal, seat, myTurn, turnKey, send: submit, arena }: {
  /** Null while the match is still loading. */
  view: PlayerView | null; legal: Action[]; seat: Seat | null; myTurn: boolean;
  /** Changes with every move: a stale selection is dropped. */
  turnKey: string; send: (a: Action) => unknown; arena: RefObject<HTMLElement | null>;
}) {
  const [sel, setSelected] = useState<Selection>(null);
  const [choice, setChoice] = useState<Choice>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  /** Whether the pending play of a hand card uses Ape (chosen in the Ape dialog). */
  const apeChoice = useRef(new Map<number, boolean>());
  const touch = useTouch();
  const me = (seat ?? 0) as Seat;
  const op = (1 - me) as Seat;

  useEffect(() => { setSelected(null); setHint(null); }, [turnKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, select, textarea')) return;
      if (e.key === 'Escape') { setSelected(null); setChoice(null); setHint(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const send = (a: Action) => { setSelected(null); setHint(null); setChoice(null); submit(a); };
  const pendingApe = (uid: number) => apeChoice.current.get(uid) ?? false;
  const playsOf = (uid: number) => legal.filter((a): a is PlayAction => a.type === 'play' && a.uid === uid);

  const selActs = sel
    ? legal.filter((a) => (sel.kind === 'hand' ? a.type === 'play' && a.uid === sel.uid && !!a.ape === pendingApe(sel.uid) : a.type === 'attack' && a.attacker === sel.uid))
    : [];
  const targets = new Set(selActs.map((a) => (a.type === 'play' || a.type === 'attack' ? a.target : undefined)).filter((t) => t !== undefined));
  const readyUnits = new Set(myTurn ? legal.filter((a) => a.type === 'attack').map((a) => (a as { attacker: number }).attacker) : []);
  const playableHand = new Set(myTurn ? legal.filter((a) => a.type === 'play').map((a) => (a as PlayAction).uid) : []);

  function clickHand(uid: number) {
    if (!myTurn) { setHint('Wait for your turn.'); return; }
    if (!playsOf(uid).length) { setHint('Not enough Gas, no space, or no valid target.'); return; }
    const armed = sel?.kind === 'hand' && sel.uid === uid;
    // Touch: the first tap only picks the card up (details + targets show); a second tap or Play commits it.
    if (touch && !armed) { setSelected({ kind: 'hand', uid }); setHint(null); return; }
    if (armed && !touch) { setSelected(null); setHint(null); return; }
    commitHand(uid);
  }

  function commitHand(uid: number) {
    const plays = playsOf(uid);
    if (!plays.length) { setHint('Not enough Gas, no space, or no valid target.'); return; }
    const hasApe = plays.some((a) => a.ape);
    const hasNormal = plays.some((a) => !a.ape);
    if (hasApe && hasNormal) { setChoice({ kind: 'ape', uid }); return; }
    continuePlay(uid, hasApe && !hasNormal);
  }

  function continuePlay(uid: number, ape: boolean) {
    apeChoice.current.set(uid, ape);
    const plays = playsOf(uid).filter((a) => !!a.ape === ape);
    if (plays.some((a) => a.condition)) { setChoice({ kind: 'prediction', uid, ape }); return; }
    const targeted = plays.filter((a) => a.target !== undefined);
    if (targeted.length && !plays.some((a) => a.target === undefined)) {
      setChoice(null);
      setSelected({ kind: 'hand', uid });
      const c = card(view!.hand.find((h) => h.uid === uid)!.cardId);
      setHint(`Choose a target for ${c.name}.${touch ? '' : ' Esc to cancel.'}`);
      return;
    }
    send(plays.find((a) => a.target === undefined) ?? plays[0]);
  }

  function clickUnit(uid: number, owner: Seat) {
    if (sel && targets.has(uid)) {
      const a = selActs.find((x) => (x.type === 'play' || x.type === 'attack') && x.target === uid);
      if (a) { send(a); return; }
    }
    if (owner === seat && readyUnits.has(uid)) {
      if (sel?.kind === 'unit' && sel.uid === uid) { setSelected(null); setHint(null); return; }
      setSelected({ kind: 'unit', uid });
      setHint('Choose a target: an enemy unit or the enemy Treasury. Guard units must be hit first.');
      return;
    }
    if (owner === seat && myTurn) {
      const u = view!.players[me].board.find((x) => x.uid === uid);
      if (u && u.attacksThisTurn > 0) setHint('That unit already attacked this turn.');
      else if (u && u.summonedTurn === view!.turn && !u.keywords.includes('rush')) setHint('Units can’t attack the turn they’re played (unless Rush).');
    }
  }

  function clickTreasury(owner: Seat) {
    if (owner === seat || sel?.kind !== 'unit' || !targets.has('treasury')) return;
    const a = selActs.find((x) => x.type === 'attack' && x.target === 'treasury');
    if (a) send(a);
  }

  // Drag and drop: the same moves as tapping, resolved from where the card was let go.
  function drop(src: DragSource, t: DropTarget) {
    if (src.kind === 'unit') {
      const target = t?.kind === 'unit' ? t.uid : t?.kind === 'treasury' && t.side === op ? 'treasury' : undefined;
      const a = target !== undefined && legal.find((x) => x.type === 'attack' && x.attacker === src.uid && x.target === target);
      if (a) { send(a); return; }
      setSelected(null);
      if (t && t.kind !== 'board') setHint('Can’t attack that. Guard units must be hit first.');
      return;
    }
    if (t?.kind === 'unit' || t?.kind === 'treasury') {
      const target = t.kind === 'unit' ? t.uid : 'treasury';
      const a = playsOf(src.uid).find((x) => (x.target as number | string | undefined) === target && !x.ape && !x.condition);
      if (a) { send(a); return; }
    }
    // Your own half of the board, including one of your units or your Treasury when the card doesn't target it
    // (a crowded board is mostly units): play it as if dropped on the lane.
    const ownSide = t?.kind === 'board'
      || (t?.kind === 'unit' && view!.players[me].board.some((u) => u.uid === t.uid))
      || (t?.kind === 'treasury' && t.side === me);
    if (ownSide) { setSelected(null); commitHand(src.uid); return; }
    setSelected(null);
    if (t) setHint('That card can’t target there.');
  }
  useBoardGestures(arena, {
    onZoom: setZoom,
    canDrag: (src) => myTurn && (src.kind === 'hand' ? playableHand.has(src.uid) : readyUnits.has(src.uid)),
    onDragStart: (src) => { setSelected(src); setHint(null); apeChoice.current.set(src.uid, false); },
    onDrop: drop,
  });

  const armedHand = sel?.kind === 'hand' ? view?.hand.find((h) => h.uid === sel.uid) : undefined;
  const armedPlays = armedHand ? playsOf(armedHand.uid) : [];
  return {
    touch, sel, choice, hint, zoom, setZoom, targets, readyUnits, playableHand, armedHand,
    /** The picked-up card can only be played on a target. */
    needsTarget: armedPlays.length > 0 && armedPlays.every((a) => a.target !== undefined && !a.condition) && !armedPlays.some((a) => a.ape),
    movesLeft: myTurn && (playableHand.size > 0 || readyUnits.size > 0),
    clickHand, commitHand, continuePlay, clickUnit, clickTreasury, send,
    closeChoice: () => setChoice(null),
    clear: () => { if (sel) { setSelected(null); setHint(null); } },
  };
}

export type BoardPlay = ReturnType<typeof useBoardPlay>;
