import type { Race } from '@forkfall/engine';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { RACE_INFO, raceName } from '../game/meta.ts';
import { sprite } from '../lib/art.ts';
import { drawWater, footOffset, paintScene, sceneLayout, sceneScale, SPRITE, type SceneLayout } from './scene.ts';

/** Left to right across the valley: the two Base races, then the two from Robinhood Chain. */
const CAST: Race[] = ['agents', 'prophets', 'brokers', 'degens'];
const FRAME_MS = 70;

/** Draws on a canvas through its pixels, one 32-bit number each. */
function pixels(canvas: HTMLCanvasElement) {
  const g = canvas.getContext('2d')!;
  const image = g.createImageData(canvas.width, canvas.height);
  const px = new Uint32Array(image.data.buffer);
  return (paint: (px: Uint32Array) => void) => { paint(px); g.putImageData(image, 0, 0); };
}

/**
 * The picture behind the hero, with the four Legendaries on its terraces: picking one starts a run as that race. It fills
 * its parent, and the element after it is the text to keep clear of.
 */
export function Scene() {
  const root = useRef<HTMLDivElement>(null);
  const still = useRef<HTMLCanvasElement>(null);
  const water = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<{ l: SceneLayout; scale: number } | null>(null);

  // Measured before the first paint and on resize: the terraces sit below the text on phones and beside it on desktops.
  useLayoutEffect(() => {
    const el = root.current!, text = el.nextElementSibling!;
    const measure = () => {
      const { width, height, top } = el.getBoundingClientRect();
      const scale = sceneScale(width);
      const l = sceneLayout(Math.ceil(width / scale), Math.ceil(height / scale), width < 700, Math.ceil((text.getBoundingClientRect().bottom - top) / scale));
      setView((v) => (v && v.scale === scale && JSON.stringify(v.l) === JSON.stringify(l) ? v : { l, scale }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el); ro.observe(text);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!view) return;
    pixels(still.current!)((px) => paintScene(view.l, px));
    pixels(water.current!)((px) => drawWater(view.l, 0, px));
  }, [view]);

  // The water moves only while it can be seen, and not at all for people who asked for less motion.
  useEffect(() => {
    if (!view || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const draw = pixels(water.current!);
    let raf = 0, last = 0, t = 0, seen = true;
    const step = (now: number) => {
      if (now - last >= FRAME_MS) { last = now; t++; draw((px) => drawWater(view.l, t, px)); }
      raf = seen ? requestAnimationFrame(step) : 0;
    };
    const io = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      if (seen && !raf) raf = requestAnimationFrame(step);
    });
    io.observe(water.current!);
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); io.disconnect(); };
  }, [view]);

  const size = view && { width: view.l.w * view.scale, height: view.l.h * view.scale };
  return (
    <div className="scene" ref={root}>
      <canvas ref={still} width={view?.l.w ?? 1} height={view?.l.h ?? 1} style={size ?? undefined} aria-hidden />
      <canvas ref={water} width={view?.l.w ?? 1} height={view?.l.h ?? 1} style={size ?? undefined} aria-hidden />
      {view && (
        <nav aria-label="Start a run as">
          {CAST.map((race, i) => {
            const s = view.l.spots[i], z = view.scale;
            return (
              <Link key={race} to={`/run?race=${race}`} className="cast" style={{
                left: s.x * z, top: (s.y - footOffset) * z, width: SPRITE * z, ['--z' as string]: `${z}px`, ['--rc' as string]: `var(--${race})`, ['--i' as string]: i,
              }}>
                <img {...sprite(RACE_INFO[race].sprite)} alt="" width={SPRITE * z} height={SPRITE * z} draggable={false} />
                <span>{raceName(race)}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </div>
  );
}
