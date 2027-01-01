/** White space a QR needs around it, in squares, for a phone to find it. */
const MARGIN = 4;

/** Draws a QR from the engine's rows of 0 and 1. Always dark on white, in both themes, because that is what a camera expects. */
export default function QrPicture({ rows, label }: { rows: string[]; label: string }) {
  const size = rows.length + MARGIN * 2;
  // Dark squares side by side become one bar, so no hairlines show between them.
  const bars = rows.flatMap((row, y) => [...row.matchAll(/1+/g)].map((run) => `M${run.index + MARGIN} ${y + MARGIN}h${run[0].length}v1h-${run[0].length}z`));
  return (
    <svg className="qr-picture" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="var(--paper)" />
      <path d={bars.join('')} fill="var(--paper-ink)" />
    </svg>
  );
}
