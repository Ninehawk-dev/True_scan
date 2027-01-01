import { cx } from '../lib/cx';

interface SecureCodePictureProps {
  /** What a screen reader says. Left out where the picture only decorates. */
  label?: string;
  className?: string;
}

/** An example drawing of a printed SecureCode: its own made-up cells, never those of a real label. */
const UNIT = 28;
const INKS = ['#ed1c24', '#00a651', '#2e3192'];
const GREYS = ['#1d1d1d', '#5c5c5c', '#9a9a9a', '#d8d8d8'];

/** The same numbers on every visit, so the picture never changes. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

const square = (x: number, y: number, size: number) => `M${x} ${y}h${size}v${size}h${-size}z`;

function cells(columns: number, rows: number, left: number, top: number, size: number, colours: string[], seed: number): Array<[string, string]> {
  const next = numbers(seed);
  const paths = colours.map(() => '');
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const pick = Math.floor(next() * colours.length);
      paths[pick] += square(left + column * size, top + row * size, size);
    }
  }
  return colours.map((colour, index) => [colour, paths[index] ?? '']);
}

const SHAPES = [
  ...cells(16, 6, UNIT, UNIT, UNIT, INKS, 11),
  ...cells(6, 16, 538 + UNIT, 258 + UNIT, UNIT, INKS, 29),
  ...cells(18, 18, 0, 258, UNIT, GREYS, 47),
];

/** What to look for on the pack: two coloured blocks beside a grey square. */
export function SecureCodePicture({ label, className }: SecureCodePictureProps) {
  return (
    <svg
      viewBox="-34 -34 830 830"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      shapeRendering="crispEdges"
      className={cx('rounded-lg bg-white', className)}
    >
      <rect x="0" y="0" width="504" height="224" fill="#000" />
      <rect x="538" y="258" width="224" height="504" fill="#000" />
      {SHAPES.map(([colour, path], index) => (
        <path key={`${colour}-${index}`} d={path} fill={colour} />
      ))}
    </svg>
  );
}
