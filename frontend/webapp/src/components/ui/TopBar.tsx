import { ArrowLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

interface TopBarProps {
  title: string;
  showBack?: boolean;
  /** Overrides the default: go back, or home when there is nothing to go back to. */
  onBack?: () => void;
  right?: ReactNode;
}

export function TopBar({ title, showBack = true, onBack, right }: TopBarProps) {
  const navigate = useNavigate();

  const goBack = () => {
    // React Router records the history index; 0 means this page was opened directly.
    const idx = (window.history.state as { idx?: unknown } | null)?.idx;
    if (typeof idx === 'number' && idx > 0) navigate(-1);
    else navigate('/');
  };

  return (
    <header className="flex items-center gap-3 border-b border-fill-2 px-4 pb-3 pt-3.5">
      {showBack && (
        <button
          type="button"
          aria-label="Back"
          onClick={onBack ?? goBack}
          className="grid h-[30px] w-[30px] flex-none place-items-center rounded-[9px] border border-line bg-panel text-ink hover:border-ink"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
      )}
      <h1 className="text-[1.02rem] font-semibold">{title}</h1>
      {right && <div className="ml-auto">{right}</div>}
    </header>
  );
}
