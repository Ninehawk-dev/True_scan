import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { hasUnsaved, setLeaveQuestion } from '../lib/unsaved';
import ConfirmDialog from './ConfirmDialog';

/** Asks once before typed work is lost. Watches every link in the app, so a page only has to say `useUnsaved(changed)`. */
export default function UnsavedGuard() {
  const navigate = useNavigate();
  const [go, setGo] = useState<(() => void) | null>(null);

  useEffect(() => {
    const ask = (next: () => void) => setGo(() => next);
    setLeaveQuestion(ask);
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !hasUnsaved()) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download') || link.origin !== window.location.origin) return;
      // Another tab or filter of the same page keeps the form open.
      if (link.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      ask(() => navigate(link.pathname + link.search + link.hash));
    };
    document.addEventListener('click', onClick, true);
    return () => {
      setLeaveQuestion(null);
      document.removeEventListener('click', onClick, true);
    };
  }, [navigate]);

  if (!go) return null;
  return (
    <ConfirmDialog
      danger
      title="Leave without saving?"
      confirmLabel="Leave"
      cancelLabel="Stay here"
      onCancel={() => setGo(null)}
      onConfirm={() => {
        setGo(null);
        go();
      }}
    >
      <p>What you changed here is not saved yet. If you leave now, it is not used.</p>
    </ConfirmDialog>
  );
}
