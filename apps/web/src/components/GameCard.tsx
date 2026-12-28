import { card, type UnitState } from '@forkfall/engine';
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import type { Forecast } from '../game/forecast.ts';
import { KEYWORD_LABEL, RACE_COLOR } from '../game/meta.ts';
import { ponchoArt, spriteCell } from '../lib/art.ts';
import { backClass } from '../lib/cosmetics.ts';

/**
 * Every card of a size is exactly as tall as every other (game.css, "Fixed slots"): a long name or rules text gets a
 * smaller font, never more height. The steps come from the text's length and were calibrated against the whole set at
 * the narrowest width a card is shown at (e2e/cards.spec.ts fails if a card is cut off or a different height).
 */
export const TEXT_STEPS = [95, 120];
export const NAME_STEPS = [20, 25];
const textStep = (text: string) => (text.length > TEXT_STEPS[1] ? 2 : text.length > TEXT_STEPS[0] ? 1 : 0);
const nameStep = (name: string) => (name.length > NAME_STEPS[1] ? 2 : name.length > NAME_STEPS[0] ? 1 : 0);

export interface GameCardProps {
  cardId: number;
  /** Board state: shows live attack/health instead of printed stats. */
  unit?: UnitState;
  /** Extra attack from Swarm, shown on top of the unit's attack. */
  bonusAttack?: number;
  /** Displayed cost (after discounts). */
  cost?: number;
  size?: 'hand' | 'board' | 'preview' | 'mini';
  playable?: boolean;
  selected?: boolean;
  targetable?: boolean;
  ready?: boolean;
  dimmed?: boolean;
  hit?: boolean;
  /** Shown on a target while an attacker is selected: what attacking it would do. */
  forecast?: Forecast;
  onClick?: () => void;
  onHover?: (cardId: number | null) => void;
  label?: string;
  /** Cosmetic foil copy: animated holo sheen over the card. */
  foil?: boolean;
  /** Hand card uid: makes the card draggable onto the board (see game/gestures.ts). */
  handUid?: number;
}

/**
 * Flat modern frame shared by every card, tinted per race; pixel art inside (GDD art direction).
 * Rarity shows in the frame material; the corner badge shows the chain of origin.
 */
export function GameCard(p: GameCardProps) {
  const c = card(p.cardId);
  const size = p.size ?? 'hand';
  const u = p.unit;
  const atk = u ? u.attack + (p.bonusAttack ?? 0) : c.attack;
  const hp = u ? u.health : c.health;
  const hurt = u ? u.health < u.maxHealth : false;
  const buffed = u ? u.attack > (c.attack ?? 0) || (p.bonusAttack ?? 0) > 0 : false;
  const kws = (u?.keywords ?? c.keywords).map((k) => KEYWORD_LABEL[k]).filter(Boolean);
  const chain = c.chain === 'base' ? 'BASE' : c.chain === 'robinhood' ? 'RH' : '';
  const cls = [
    'gcard', `gcard-${size}`, `r-${c.rarity}`, c.chain !== 'any' ? `ch-${c.chain}` : '',
    p.playable && 'is-playable', p.selected && 'is-selected', p.targetable && 'is-target',
    p.ready && 'is-ready', p.foil && 'is-foil', p.dimmed && 'is-dim', p.hit && 'is-hit', p.onClick && 'is-clickable',
  ].filter(Boolean).join(' ');
  const style = { ['--rc' as string]: RACE_COLOR[c.faction] } as CSSProperties;
  const interactive = !!p.onClick;
  const art = ponchoArt(p.cardId);
  const onKey = (e: KeyboardEvent) => { if (interactive && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); p.onClick!(); } };
  const onClick = (e: MouseEvent) => { e.stopPropagation(); p.onClick?.(); };

  return (
    <div
      className={cls}
      style={style}
      data-uid={u?.uid}
      data-card={u ? p.cardId : undefined}
      data-hand={p.handUid}
      data-zoom={p.cardId}
      data-tl={textStep(c.text) || undefined}
      data-nl={nameStep(c.name) || undefined}
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={p.label ?? `${c.name}${u ? `, ${atk} attack, ${hp} health${kws.length ? `, ${kws.join(', ')}` : ''}` : `, costs ${p.cost ?? c.cost}`}${p.forecast ? `. Attack: ${p.forecast.kills ? 'destroys it' : `deals ${p.forecast.deals}`}, ${p.forecast.dies ? 'your unit is destroyed' : `your unit takes ${p.forecast.takes}`}` : ''}`}
      aria-pressed={interactive ? !!p.selected : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={onKey}
      onMouseEnter={() => p.onHover?.(p.cardId)}
      onMouseLeave={() => p.onHover?.(null)}
      onFocus={() => p.onHover?.(p.cardId)}
      onBlur={() => p.onHover?.(null)}
    >
      {u?.keywords.includes('guard') && <GuardMark />}
      {!u && <span className={`gc-cost ${p.cost !== undefined && p.cost < c.cost ? 'cheaper' : ''}`}>{p.cost ?? c.cost}</span>}
      {chain && <span className="gc-chain">{chain}</span>}
      <div className="gc-art">
        {art
          ? <img src={art} alt="" draggable={false} loading="lazy" decoding="async" />
          : <span className="gc-sprite" style={spriteCell(p.cardId)} aria-hidden />}
      </div>
      <div className="gc-name">{c.name}</div>
      {size !== 'board' && size !== 'mini' && <div className="gc-text">{c.text}</div>}
      {(size === 'board' || size === 'mini') && <div className="gc-kw">{kws.join(' · ')}</div>}
      {c.type === 'unit' ? (
        <div className="gc-stats">
          <span className={`gc-atk ${buffed ? 'up' : ''}`}>{atk}</span>
          <span className={`gc-hp ${hurt ? 'down' : ''}`}>{hp}</span>
        </div>
      ) : (
        <div className="gc-type">{c.type}</div>
      )}
      {p.forecast && (
        <span className="gc-forecast" aria-hidden>
          <b className={p.forecast.kills ? 'ko' : ''}>{p.forecast.kills ? 'DESTROYS' : `−${p.forecast.deals}`}</b>
          {p.forecast.takes > 0 && <i className={p.forecast.dies ? 'ko' : ''}>{p.forecast.dies ? 'you lose it' : `you −${p.forecast.takes}`}</i>}
        </span>
      )}
      {p.ready && <span className="gc-ready">READY</span>}
    </div>
  );
}

/** A shield on every Guard in play: it has to be attacked first, and phones have no room for the keyword's name. */
const GuardMark = () => (
  <svg className="gc-guard" viewBox="0 0 11 12" shapeRendering="crispEdges" aria-hidden>
    <path fill="#0a0c12" d="M0 0h11v8h-1v1H9v1H8v1H7v1H4v-1H3v-1H2V9H1V8H0z" />
    <path fill="#dfe9ff" d="M1 1h9v6H9v1H8v1H7v1H4V9H3V8H2V7H1z" />
    <path fill="#5f8df5" d="M5 2h4v5H8v1H7v1H5z" />
  </svg>
);

/** Face-down card back for hidden hands and decks. */
export function CardBack({ small, back }: { small?: boolean; back?: string | null }) {
  return <div className={`gcard-back ${small ? 'small' : ''} ${backClass(back)}`} aria-hidden />;
}
