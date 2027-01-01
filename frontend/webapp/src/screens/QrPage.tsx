import { QrCode, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { KeyValueRow } from '../components/ui/KeyValueRow';
import { TopBar } from '../components/ui/TopBar';
import { LocationConsent } from '../features/LocationConsent';
import { RecallCheckFailed, RecallNotice } from '../features/RecallNotice';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useLocationConsent } from '../hooks/useLocationConsent';
import { useRecall } from '../hooks/useRecall';
import { useStartScan } from '../hooks/useStartScan';
import { expiredFor, expiryState } from '../lib/expiry';
import { formatDate, formatMonthYear } from '../lib/format';
import { locationForScan } from '../lib/location';
import { linkScanToQr } from '../lib/qrLink';
import { checkQr, type QrResult } from '../services/qrService';

type View = { status: 'waiting' } | { status: 'loading' } | { status: 'done'; result: QrResult } | { status: 'error'; message: string };

const HEADINGS: Record<QrResult['state'], string> = {
  registered: 'This label is registered',
  not_active: 'This label is not active yet',
  withdrawn: "Don't trust this label",
  flagged: 'This label needs a closer look',
  not_registered: "We don't recognise this label",
};

const EXPLAIN: Record<QrResult['state'], string> = {
  registered: 'TrueScan issued this label. A QR code on its own can be copied, so this does not prove the pack is original.',
  not_active: "The brand hasn't confirmed this label as printed and sent out. Ask the seller where the pack came from.",
  withdrawn: 'This label was withdrawn or never released for sale. A pack carrying it should not have reached a shop.',
  flagged: 'This label has been flagged for unusual activity. Check the pack with your camera and contact the brand if it does not pass.',
  not_registered: 'This QR code is not one TrueScan issued. It may be a copy or a mistake.',
};

/** The page a printed QR opens. Facts about the label, and the stronger check offered next to them. */
export function QrPage() {
  useDocumentTitle('Label check');
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const startScan = useStartScan();
  const consent = useLocationConsent();
  const [view, setView] = useState<View>({ status: 'waiting' });
  const [attempt, setAttempt] = useState(0);
  const sent = useRef<string | null>(null);
  const result = view.status === 'done' ? view.result : undefined;
  const recall = useRecall(result && result.state !== 'not_registered' ? result.serial : undefined);

  useEffect(() => {
    if (consent.state !== 'ready') return;
    const key = `${token}:${attempt}`;
    if (sent.current === key) return; // StrictMode runs effects twice: one check, one record
    sent.current = key;
    setView({ status: 'loading' });
    locationForScan()
      .then((reading) => checkQr(token, reading))
      .then((answer) => setView({ status: 'done', result: answer }))
      .catch((error: unknown) => setView({ status: 'error', message: error instanceof Error ? error.message : 'Something went wrong. Try again.' }));
  }, [consent.state, token, attempt]);

  if (consent.state !== 'ready') {
    return (
      <>
        <TopBar title="Check this label" />
        <div className="flex-1 px-[18px] pb-3 pt-[18px]">
          {consent.state === 'ask' || consent.state === 'waiting' || consent.state === 'help' ? (
            <LocationConsent
              state={consent.state}
              failure={consent.failure}
              onAllow={() => void consent.allow()}
              onRetry={() => void consent.retry()}
              onSkip={consent.skip}
            />
          ) : (
            <p role="status" className="text-[0.8rem] text-muted">
              Getting ready…
            </p>
          )}
        </div>
      </>
    );
  }

  if (view.status === 'error') {
    return (
      <>
        <TopBar title="Check this label" />
        <div className="flex flex-1 flex-col gap-3 px-[18px] pb-3 pt-[18px]" role="alert">
          <h2 className="text-[1.1rem] font-semibold">We couldn't check this label</h2>
          <p className="text-[0.84rem]">{view.message}</p>
          <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      </>
    );
  }

  if (!result) {
    return (
      <>
        <TopBar title="Check this label" />
        <p role="status" className="px-[18px] pt-[18px] text-[0.84rem] text-muted">
          Checking this label…
        </p>
      </>
    );
  }

  const product = result.product;
  const expiry = expiryState(product?.expiryDate);
  const expired = expiry.state === 'expired';
  const bad = expired || result.state !== 'registered';
  const startCameraCheck = () => {
    // The scan that follows carries this QR's token, so the server can tell a QR from one label
    // and a SecureCode from another. A QR we don't recognise names no label: nothing to link.
    if (result.state !== 'not_registered') linkScanToQr(token);
    startScan();
  };
  return (
    <>
      <TopBar title="Label check" />
      {recall.state.status === 'found' ? <RecallNotice recall={recall.state.recall} /> : null}
      {recall.state.status !== 'found' && product && expiry.state === 'expired' ? (
        <section className="bg-bad-bg px-[18px] pb-4 pt-[22px]" aria-label="Expiry warning">
          <p className="text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-bad-ink">Expired</p>
          <h2 className="mt-1.5 text-xl font-semibold text-bad-ink">Don't use this product</h2>
          <p className="mt-2 text-[0.85rem] text-ink">
            This pack expired in {formatMonthYear(product.expiryDate)}, {expiredFor(expiry.months)}. Tell the shop you bought it from.
          </p>
        </section>
      ) : null}
      {recall.state.status === 'failed' ? <RecallCheckFailed onRetry={recall.retry} /> : null}
      <div className="flex flex-1 flex-col gap-4 px-[18px] pb-4 pt-[18px]">
        <section aria-labelledby="qr-heading" className="flex flex-col gap-2">
          <span className={`grid h-12 w-12 place-items-center rounded-full ${bad ? 'bg-bad-bg text-bad-ink' : 'bg-fill-2 text-ink'}`}>
            {bad ? <TriangleAlert size={22} aria-hidden="true" /> : <QrCode size={22} aria-hidden="true" />}
          </span>
          <h2 id="qr-heading" className="text-[1.2rem] font-semibold">
            {HEADINGS[result.state]}
          </h2>
          <p className="text-[0.84rem]">{EXPLAIN[result.state]}</p>
        </section>

        {/* The QR and the SecureCode are one mark: the camera check is the next step, not an extra. */}
        <section className="flex flex-col gap-2.5 rounded-xl bg-fill-2 p-3.5" aria-labelledby="qr-next">
          <h3 id="qr-next" className="text-[0.95rem] font-semibold">
            Now check the SecureCode beside the QR
          </h3>
          <p className="text-[0.82rem]">
            Scan the SecureCode printed beside this QR code. It tells you more than the QR code alone.
          </p>
          <Button onClick={startCameraCheck}>Check the SecureCode with your camera</Button>
        </section>

        {product ? (
          <dl className="m-0 rounded-xl border border-line px-3.5 py-1">
            <KeyValueRow label="Product" value={product.name} />
            <KeyValueRow label="Brand" value={product.brand || result.brandName || '—'} />
            {product.volume ? <KeyValueRow label="Size" value={product.volume} /> : null}
            <KeyValueRow label="Batch" value={<span className="font-mono">{product.batchNo}</span>} />
            <KeyValueRow label="Made" value={formatDate(product.mfgDate)} />
            <KeyValueRow label="Expires" value={formatMonthYear(product.expiryDate)} />
            {product.origin ? <KeyValueRow label="Made in" value={product.origin} /> : null}
          </dl>
        ) : null}

        {result.timesChecked ? (
          <p className="text-[0.84rem]">
            {result.firstCheck
              ? 'Nobody had checked this label before you.'
              : `This label has now been checked ${result.timesChecked} times.${result.timesChecked > 3 ? ' A new pack is rarely checked this often: be careful with it.' : ''}`}
          </p>
        ) : null}

        {bad ? (
          <Button variant="ghost" onClick={() => navigate(result.serial ? `/report?code=${encodeURIComponent(result.serial)}` : '/report')}>
            Report this product
          </Button>
        ) : null}
      </div>
    </>
  );
}
