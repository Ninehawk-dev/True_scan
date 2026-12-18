import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { ShapePoint } from '../../lib/types';

/** The box the points live in: 16 columns of the top grid, 6 shared rows, 16 columns of the right grid. */
const SIZE = { x: 16, y: 6, z: 16 };
const DRAG_STEP_PX = 40;

/**
 * A point turned a quarter `turns` times about the vertical axis, then drawn isometrically.
 * Returns screen offsets in cube units (before scaling) and a depth for back-to-front drawing.
 */
export function placePoint([x, y, z]: ShapePoint, turns: number) {
  let [a, b] = [x - (SIZE.x - 1) / 2, z - (SIZE.z - 1) / 2];
  for (let i = 0; i < ((turns % 4) + 4) % 4; i += 1) [a, b] = [-b, a];
  const up = SIZE.y - 1 - y; // row 0 is the top of the label, so it sits highest
  return { sx: (a - b) * 0.866, sy: (a + b) * 0.5 - up, depth: a + b + up * 0.01 };
}

function cssColour(el: Element, name: string, fallback: string) {
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return value || fallback;
}

/**
 * The label's two colour grids meet like two walls; where a row's cells agree in depth there is a point.
 * This draws those points as small cubes. It is a picture of the printed grids, never a proof of the pack.
 */
export function MatrixShape({ shape }: { shape: ShapePoint[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [turns, setTurns] = useState(0);
  const drag = useRef<number | null>(null);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const width = el.clientWidth || 320;
    const height = el.clientHeight || 220;
    el.width = Math.round(width * ratio);
    el.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Depth 1-3 shades the cubes; the screen's own colours, never the verdict green.
    const shades: [string, string, string] = [
      cssColour(el, '--n-muted', 'grey'),
      cssColour(el, '--n-ink-2', 'silver'),
      cssColour(el, '--n-brass', 'lightsteelblue'),
    ];
    const edge = cssColour(el, '--n-bg', 'black');
    const unit = Math.min(width / 30, height / 22);
    const placed = shape.map((p) => ({ p, ...placePoint(p, turns) })).sort((m, n) => m.depth - n.depth);
    const cx = width / 2;
    const cy = height / 2 + unit * 2;
    const h = unit * 0.5;
    for (const { p, sx, sy } of placed) {
      const x = cx + sx * unit;
      const y = cy + sy * unit;
      ctx.fillStyle = p[3] >= 3 ? shades[2] : p[3] === 2 ? shades[1] : shades[0];
      ctx.strokeStyle = edge;
      ctx.lineWidth = 0.6;
      // top face, then the two visible sides, each a little darker
      const faces: Array<[number, Array<[number, number]>]> = [
        [1, [[x, y - h], [x + h * 0.866, y - h * 0.5], [x, y], [x - h * 0.866, y - h * 0.5]]],
        [0.78, [[x - h * 0.866, y - h * 0.5], [x, y], [x, y + h], [x - h * 0.866, y + h * 0.5]]],
        [0.6, [[x + h * 0.866, y - h * 0.5], [x, y], [x, y + h], [x + h * 0.866, y + h * 0.5]]],
      ];
      for (const [alpha, corners] of faces) {
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        corners.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
    }
  }, [shape, turns]);

  const turn = (by: number) => setTurns((t) => (((t + by) % 4) + 4) % 4);
  const onDown = (e: PointerEvent<HTMLCanvasElement>) => {
    drag.current = e.clientX;
  };
  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current === null) return;
    const moved = e.clientX - drag.current;
    if (Math.abs(moved) >= DRAG_STEP_PX) {
      turn(moved > 0 ? 1 : -1);
      drag.current = e.clientX;
    }
  };
  const onUp = () => {
    drag.current = null;
  };

  return (
    <section className="night-card night-pad night-shape" aria-labelledby="night-shape-title">
      <h3 id="night-shape-title" className="night-h">
        3D mark for this code
      </h3>
      <canvas
        ref={canvas}
        className="night-shape-canvas"
        role="img"
        aria-label={`${shape.length} points where this label's two colour grids meet, seen from side ${turns + 1} of 4`}
        data-turns={turns}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onUp}
      />
      <div className="night-actions-row">
        <button type="button" className="night-btn night-btn-wire" onClick={() => turn(-1)}>
          Turn left
        </button>
        <button type="button" className="night-btn night-btn-wire" onClick={() => turn(1)}>
          Turn right
        </button>
      </div>
      <p className="night-note">
        Drawn from the colours printed on this label. It is a picture of the label's grids, not a check of the pack.
      </p>
    </section>
  );
}
