import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

/** The shared TopBar's behaviour, in the night materials. */
export function NightTopBar({ title, right }: { title: string; right?: ReactNode }) {
  const navigate = useNavigate();

  const goBack = () => {
    // React Router records the history index; 0 means this page was opened directly.
    const idx = (window.history.state as { idx?: unknown } | null)?.idx;
    if (typeof idx === 'number' && idx > 0) navigate(-1);
    else navigate('/');
  };

  return (
    <header className="night-top">
      <button type="button" aria-label="Back" onClick={goBack} className="night-icon-btn">
        <ArrowLeft size={16} aria-hidden="true" />
      </button>
      <h1>{title}</h1>
      {right && <div className="right">{right}</div>}
    </header>
  );
}
