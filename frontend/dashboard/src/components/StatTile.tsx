import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export type TileTone = 'plain' | 'green' | 'amber' | 'blue';

/** A stat tile: a small icon chip, what is counted, the number, and one line of context. Tinted by meaning, never by decoration alone. */
export default function StatTile({
  icon,
  label,
  value,
  detail,
  tone = 'plain',
  to,
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: TileTone;
  to?: string;
}) {
  const body = (
    <>
      <span className="ico" aria-hidden="true">
        {icon}
      </span>
      <span>
        <span className="k">{label}</span>
        <span className="v">{value}</span>
        {detail ? <span className="d">{detail}</span> : null}
      </span>
    </>
  );
  const cls = `stat tone-${tone}`;
  return to ? (
    <Link className={cls} to={to}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}
