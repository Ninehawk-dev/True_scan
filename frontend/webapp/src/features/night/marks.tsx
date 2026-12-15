/** The two verdict marks, drawn once so the entry and the resting badge share them. */

const DOTS: Array<[number, number]> = [
  [18, 18],
  [28, 23],
  [38, 16],
  [49, 24],
  [57, 17],
  [20, 33],
  [33, 36],
  [45, 33],
  [56, 37],
  [24, 47],
  [36, 50],
  [48, 45],
  [58, 50],
  [19, 57],
  [31, 60],
  [44, 58],
  [54, 61],
];

/** Genuine: a line sweeps the printed pattern's own dots, the ring closes, the tick strikes. */
export function SweepMark({ size = 92, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg viewBox="0 0 80 80" width={size} height={size} aria-hidden="true">
      <g className={animated ? 'night-sweep' : undefined}>
        {animated && (
          <>
            <g fill="#afe6ca">
              {DOTS.map(([x, y]) => (
                <rect key={`${x}-${y}`} className="dot" x={x} y={y} width="5" height="5" />
              ))}
            </g>
            <rect className="line" x="6" y="12" width="68" height="2" rx="1" fill="#b3c3ff" />
          </>
        )}
        <circle className="ring" cx="40" cy="40" r="34" fill="none" stroke="#afe6ca" strokeWidth="2.6" />
        <path
          className="tick"
          d="M28 41.5 36.5 50 53 31"
          fill="none"
          stroke="#afe6ca"
          strokeWidth="4.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}

/** Could not verify: the alert badge the app already uses, drawn on the dark ground. */
export function AlertMark({ size = 46, animated = false }: { size?: number; animated?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="#ffc2c6"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <g className={animated ? 'night-tri' : undefined}>
        <path
          className="edge"
          pathLength="100"
          d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"
        />
        <path className="bang" d="M12 9v4" />
        <path className="bang" d="M12 17h.01" />
      </g>
    </svg>
  );
}
