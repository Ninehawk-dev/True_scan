import { Bell, BookOpen, History as HistoryIcon, ImageUp, Keyboard, ScanLine, TriangleAlert, User } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { ICON_BUTTON_CLASS } from '../components/ui/classes';
import { LogoMark } from '../components/ui/LogoMark';
import { ScanReticle } from '../features/ScanReticle';
import { SecureCodePicture } from '../features/SecureCodePicture';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useStartScan } from '../hooks/useStartScan';
import { useVerificationService } from '../hooks/useVerificationService';
import { cx } from '../lib/cx';
import { endScan } from '../lib/retakes';

const QUICK_CARD = 'block rounded-xl border border-line bg-panel p-3 text-left hover:border-ink';
const QUICK_ICON = 'mb-2 grid h-[34px] w-[34px] place-items-center rounded-[9px] bg-fill text-ink';
const QUICK_TITLE = 'block text-[0.86rem] font-semibold';
const QUICK_NOTE = 'block text-[0.72rem] text-muted';

export function Home() {
  useDocumentTitle('');
  const startScan = useStartScan();
  const photoMode = useVerificationService().mode === 'photo';
  const [learnOpen, setLearnOpen] = useState(false);
  const learnId = useId();

  // The scanner is fetched while the shopper reads this page, so a weak signal at the shelf does not stop it.
  useEffect(() => {
    if (!photoMode) return;
    const timer = window.setTimeout(() => void import('../features/LabelPhoto').catch(() => undefined), 1200);
    return () => window.clearTimeout(timer);
  }, [photoMode]);

  return (
    <div className="flex-1 px-[18px] pb-3 pt-[18px]">
      <header className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <LogoMark />
          <span className="font-bold">TrueScan</span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled
            aria-label="Notifications (coming soon)"
            title="Coming soon"
            className={cx(ICON_BUTTON_CLASS, 'disabled:cursor-not-allowed')}
          >
            <Bell size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled
            aria-label="Profile (coming soon)"
            title="Coming soon"
            className={cx(ICON_BUTTON_CLASS, 'disabled:cursor-not-allowed')}
          >
            <User size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="rounded-2xl border border-line bg-fill-2 px-[18px] py-[22px] text-center">
        <ScanReticle
          tone="dark"
          className="mx-auto mb-3.5 mt-1.5 grid h-[120px] w-[120px] place-items-center rounded-[26px] border-2 border-dashed border-line-strong"
        >
          {photoMode ? <SecureCodePicture className="h-[84px] w-[84px]" /> : <span className="text-[0.72rem] text-muted">SecureCode</span>}
        </ScanReticle>
        <h1 className="mb-1 text-[1.05rem] font-semibold">Check your product</h1>
        <p className="mb-4 text-[0.72rem] text-muted">{photoMode ? 'Scan the SecureCode on the pack to check it with the brand. It looks like the picture above.' : 'Scan the code on the pack to check it with the brand.'}</p>
        <Button onClick={() => startScan()}>
          <ScanLine size={18} aria-hidden="true" />
          Verify a product
        </Button>
      </section>

      <div className="mt-3.5 grid grid-cols-2 gap-2.5">
        <Link to="/scan/manual" onClick={endScan} className={QUICK_CARD}>
          <span className={QUICK_ICON}>
            {photoMode ? <ImageUp size={18} aria-hidden="true" /> : <Keyboard size={18} aria-hidden="true" />}
          </span>
          <span className={QUICK_TITLE}>{photoMode ? 'Upload a photo' : 'Enter code manually'}</span>
          <span className={QUICK_NOTE}>{photoMode ? 'Use a photo of the SecureCode' : 'Type the batch / serial code'}</span>
        </Link>
        <Link to="/history" className={QUICK_CARD}>
          <span className={QUICK_ICON}>
            <HistoryIcon size={18} aria-hidden="true" />
          </span>
          <span className={QUICK_TITLE}>Scan history</span>
          <span className={QUICK_NOTE}>Your past verifications</span>
        </Link>
        <Link to="/report" className={QUICK_CARD}>
          <span className={QUICK_ICON}>
            <TriangleAlert size={18} aria-hidden="true" />
          </span>
          <span className={QUICK_TITLE}>Report a product</span>
          <span className={QUICK_NOTE}>Tell the brand about a problem</span>
        </Link>
        <button
          type="button"
          aria-expanded={learnOpen}
          aria-controls={learnId}
          onClick={() => setLearnOpen((open) => !open)}
          className={QUICK_CARD}
        >
          <span className={QUICK_ICON}>
            <BookOpen size={18} aria-hidden="true" />
          </span>
          <span className={QUICK_TITLE}>Learn more</span>
          <span className={QUICK_NOTE}>How verification works</span>
        </button>
      </div>

      <section id={learnId} hidden={!learnOpen} className="mt-3.5 rounded-xl border border-line p-3.5">
        <h2 className="mb-2 text-[0.9rem] font-semibold">How verification works</h2>
        <ol className="list-decimal space-y-1.5 pl-5 text-[0.8rem]">
          <li>{photoMode ? 'Scan the SecureCode on the pack, or upload a photo of it.' : 'Scan the code on the pack, or type it in.'}</li>
          <li>TrueScan checks it with the brand.</li>
          <li>You see whether the brand has registered it, and its product details.</li>
        </ol>
        <p className="mt-2 text-[0.72rem] text-muted">
          If a check fails, don't use the product. Report it so the brand can act.
        </p>
        <p className="mt-3 border-t border-line pt-3 text-[0.72rem] text-muted">
          For TrueScan staff:{' '}
          <Link to="/calibrate" className="underline">
            Calibration
          </Link>
        </p>
      </section>
    </div>
  );
}
