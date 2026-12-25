const ROWS = 6;
const COLS = 16;
const PER_GRID = ROWS * COLS;

type Mark = 'ok' | 'weak' | 'wrong' | 'unread';
const MARKS: Record<string, Mark> = { '.': 'ok', ':': 'weak', x: 'wrong', '?': 'unread' };

/** Counts of each kind of cell in a 192-character read (see ScanDetail.cells). */
export function cellCounts(cells: string): Record<Mark, number> {
  const out: Record<Mark, number> = { ok: 0, weak: 0, wrong: 0, unread: 0 };
  for (const ch of cells) out[MARKS[ch] ?? 'ok'] += 1;
  return out;
}

function Grid({ title, cells }: { title: string; cells: string }) {
  const counts = cellCounts(cells);
  return (
    <figure className="cellmap">
      <figcaption>{title}</figcaption>
      <svg
        viewBox={`0 0 ${COLS} ${ROWS}`}
        role="img"
        aria-label={`${title}: ${counts.wrong} cells read as another colour, ${counts.unread} unread, ${counts.weak} only just read, of ${PER_GRID}`}
      >
        {[...cells].map((ch, i) => {
          const mark = MARKS[ch] ?? 'ok';
          const x = i % COLS;
          const y = Math.floor(i / COLS);
          return (
            <g key={i}>
              <rect className={mark} x={x + 0.06} y={y + 0.06} width={0.88} height={0.88} />
              {/* A shape as well as a colour, so the marks read without colour vision. */}
              {mark === 'wrong' ? <path className="cross" d={`M${x + 0.28} ${y + 0.28}l.44 .44m0-.44l-.44 .44`} /> : null}
              {mark === 'unread' ? <circle className="hole" cx={x + 0.5} cy={y + 0.5} r={0.16} /> : null}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

/** The two colour grids of a scanned label, showing which cells the photo misread. Display only. */
export default function CellMap({ cells }: { cells: string }) {
  if (cells.length !== 2 * PER_GRID) return null;
  const counts = cellCounts(cells);
  return (
    <div>
      <h3 style={{ marginBottom: 6 }}>Colour cells as read</h3>
      <div className="cellmaps">
        <Grid title="Top grid" cells={cells.slice(0, PER_GRID)} />
        <Grid title="Right grid" cells={cells.slice(PER_GRID)} />
      </div>
      <p className="small muted" style={{ marginTop: 6 }}>
        Of {cells.length} cells: {counts.wrong} read as another colour (✕), {counts.unread} unread (○), {counts.weak} only just
        read (darker). A cluster in one corner points at glare or a fold; cells spread all over point at weak colour.
      </p>
    </div>
  );
}
