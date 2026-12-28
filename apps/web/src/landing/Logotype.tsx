/** FORKFALL cut in blocks on the picture's grid. FORK is Base's half, FALL is Robinhood Chain's. */
const GLYPHS: Record<string, string[]> = {
  F: ['#########', '#########', '###......', '###......', '#######..', '#######..', '#######..', '###......', '###......', '###......', '###......'],
  O: ['.#######.', '#########', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '###...###', '#########', '.#######.'],
  R: ['########.', '#########', '###...###', '###...###', '#########', '########.', '######...', '###.###..', '###..###.', '###...###', '###...###'],
  K: ['###...###', '###..####', '###.####.', '#######..', '######...', '#####....', '######...', '#######..', '###.####.', '###..####', '###...###'],
  A: ['.#######.', '#########', '###...###', '###...###', '###...###', '#########', '#########', '###...###', '###...###', '###...###', '###...###'],
  L: ['###......', '###......', '###......', '###......', '###......', '###......', '###......', '###......', '###......', '#########', '#########'],
};
const GW = 9, GH = 11, GAP = 2, DEPTH = 2;
/** Light from the top: bands of one ramp per half, then the block's side below. */
const BANDS = [['#f2f9ff', '#cfe8ff', '#9ccfff', '#63aefb'], ['#fbffef', '#e9fcb9', '#c6f064', '#93d437']];
const SIDE = ['#1d3f9c', '#256b2c'];

/** Horizontal runs instead of single pixels: about 180 rects for the whole word. */
function word(text: string, half: 0 | 1, x0: number, y0: number) {
  const out: { x: number; y: number; w: number; h: number; fill: string }[] = [];
  [...text].forEach((ch, i) => {
    const rows = GLYPHS[ch], ox = x0 + i * (GW + GAP);
    const at = (x: number, y: number) => rows[y]?.[x] === '#';
    for (let y = 0; y < GH + DEPTH; y++) {
      for (let x = 0; x < GW;) {
        const face = at(x, y);
        const side = !face && (at(x, y - 1) || at(x, y - 2));
        let w = 1;
        while (x + w < GW && at(x + w, y) === face && (face || (at(x + w, y - 1) || at(x + w, y - 2)) === side)) w++;
        if (face || side) out.push({ x: ox + x, y: y0 + y, w, h: 1, fill: face ? BANDS[half][Math.min(3, Math.floor((y * 4) / GH))] : SIDE[half] });
        x += w;
      }
    }
  });
  return out;
}

/** In one row, or FORK over FALL (`stacked`); landing.css shows the one that fits. */
export function Logotype({ stacked }: { stacked?: boolean }) {
  const half = 4 * GW + 3 * GAP;
  const w = stacked ? half : half * 2 + GAP + 1, h = stacked ? 2 * (GH + DEPTH) + 1 : GH + DEPTH;
  const rects = [...word('FORK', 0, 0, 0), ...word('FALL', 1, stacked ? 0 : half + GAP + 1, stacked ? GH + DEPTH + 1 : 0)];
  return (
    <svg className={`logotype ${stacked ? 'stack' : 'row'}`} viewBox={`0 0 ${w} ${h}`} shapeRendering="crispEdges" aria-hidden>
      {rects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />)}
    </svg>
  );
}
