import { useState } from 'react';
import { isMuted, setMuted } from '../lib/sfx.ts';

export function MuteButton({ item }: { item?: boolean }) {
  const [muted, setM] = useState(isMuted());
  const flip = () => { setMuted(!muted); setM(!muted); };
  if (item) return <button className="item" role="menuitem" onClick={flip}>{muted ? '🔇 Sound off' : '🔊 Sound on'}</button>;
  return (
    <button className="btn btn-ghost icon-only" onClick={flip}
      aria-label={muted ? 'Unmute sounds' : 'Mute sounds'} title={muted ? 'Sound off' : 'Sound on'}>{muted ? '🔇' : '🔊'}</button>
  );
}
