import type { Overview } from '../lib/types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A tick step that gives about four whole-number gridlines. */
export function niceScale(max: number): { top: number; step: number } {
  if (max <= 4) return { top: 4, step: 1 };
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough && Number.isInteger(s)) ?? 10 * power;
  return { top: Math.ceil(max / step) * step, step };
}

function dayLabel(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? ''}`;
}

export default function ScanChart({ series }: { series: Overview['series'] }) {
  const W = 640;
  const H = 230;
  const left = 40;
  const right = 10;
  const top = 12;
  const bottom = 28;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const max = Math.max(0, ...series.map((d) => d.genuine + d.not_verified));
  const { top: yTop, step } = niceScale(max);
  const y = (v: number) => top + plotH - (v / yTop) * plotH;
  const slot = plotW / Math.max(series.length, 1);
  const barW = Math.max(1.5, slot * 0.68);
  const labelEvery = Math.max(1, Math.ceil(series.length / 7));
  const ticks: number[] = [];
  for (let v = 0; v <= yTop; v += step) ticks.push(v);
  const total = series.reduce((sum, d) => sum + d.genuine + d.not_verified, 0);

  return (
    <div className="chart scroll">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Scans per day: ${total} scans over ${series.length} days, genuine and could not verify stacked`}>
        {ticks.map((v) => (
          <g key={v}>
            <line className="grid-line" x1={left} x2={W - right} y1={y(v)} y2={y(v)} />
            <text x={left - 6} y={y(v) + 3.5} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {series.map((d, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          const okH = (d.genuine / yTop) * plotH;
          const badH = (d.not_verified / yTop) * plotH;
          return (
            <g key={d.date}>
              <title>{`${dayLabel(d.date)}: ${d.genuine} genuine, ${d.not_verified} could not verify`}</title>
              {d.genuine > 0 ? <rect className="bar-ok" x={x} y={top + plotH - okH} width={barW} height={okH} /> : null}
              {d.not_verified > 0 ? <rect className="bar-bad" x={x} y={top + plotH - okH - badH} width={barW} height={badH} /> : null}
              {i % labelEvery === 0 || i === series.length - 1 ? (
                <text x={left + i * slot + slot / 2} y={H - 10} textAnchor="middle">
                  {dayLabel(d.date)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
