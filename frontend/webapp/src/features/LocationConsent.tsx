import { MapPin, MapPinOff } from 'lucide-react';
import { Button } from '../components/ui/Button';
import type { ConsentFailure } from '../hooks/useLocationConsent';

interface LocationConsentProps {
  /** ask: explain and let the shopper allow. waiting: the browser's question is open. help: it did not work. */
  state: 'ask' | 'waiting' | 'help';
  failure?: ConsentFailure | null;
  onAllow: () => void;
  onRetry: () => void;
  onSkip: () => void;
}

const isApple = () => typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

function Steps() {
  const android = (
    <li key="android">
      <b>Android (Chrome):</b> tap the lock icon next to the address, then <b>Permissions</b>, then <b>Location</b>, and choose{' '}
      <b>Allow</b>.
    </li>
  );
  const iphone = (
    <li key="iphone">
      <b>iPhone (Safari):</b> open <b>Settings</b>, then <b>Privacy &amp; Security</b>, then <b>Location Services</b>, and make sure
      it is on. In Safari, tap <b>aA</b> in the address bar, then <b>Website Settings</b>, then <b>Location</b>, and choose{' '}
      <b>Allow</b>.
    </li>
  );
  return <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[0.8rem]">{isApple() ? [iphone, android] : [android, iphone]}</ul>;
}

/**
 * Asked on every scan until the browser has location allowed. A shopper who still says no can go on:
 * they see their result, and the brand is told the scan had no location.
 */
export function LocationConsent({ state, failure, onAllow, onRetry, onSkip }: LocationConsentProps) {
  if (state === 'waiting') {
    return (
      <section aria-labelledby="location-consent-title" className="flex flex-col gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
          <MapPin size={22} aria-hidden="true" />
        </span>
        <h2 id="location-consent-title" className="text-[1.15rem] font-semibold">
          Getting your location…
        </h2>
        <p role="status" className="text-[0.84rem]">
          Your phone is asking for permission. Choose <b>Allow</b> in the box at the top or bottom of the screen.
        </p>
      </section>
    );
  }

  if (state === 'help') {
    const blocked = failure === 'denied';
    return (
      <section aria-labelledby="location-consent-title" className="flex flex-col gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
          <MapPinOff size={22} aria-hidden="true" />
        </span>
        <h2 id="location-consent-title" className="text-[1.15rem] font-semibold">
          {blocked ? 'Location is switched off for this page' : "We couldn't find your location"}
        </h2>
        {blocked ? (
          <>
            <p className="text-[0.84rem]">Turn it on to check this product. Your phone will not ask again, so it has to be done in settings:</p>
            <Steps />
          </>
        ) : (
          <p className="text-[0.84rem]">
            {failure === 'unavailable'
              ? "This phone didn't give a position. Check that location (GPS) is on in its settings"
              : 'It took too long. Check that location (GPS) is on, or move near a window or outside'}
            , then try again.
          </p>
        )}
        <Button onClick={onRetry}>Try again</Button>
        <button
          type="button"
          onClick={onSkip}
          className="self-center rounded-lg px-3 py-2 text-[0.8rem] text-muted underline underline-offset-2 hover:text-ink"
        >
          Continue without location
        </button>
        <p className="text-[0.72rem] text-muted">
          You will still see your result. The brand is told that this scan came without a location, which can make a check
          less certain.
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="location-consent-title" className="flex flex-col gap-3">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
        <MapPin size={22} aria-hidden="true" />
      </span>
      <h2 id="location-consent-title" className="text-[1.15rem] font-semibold">
        Turn on location to check this product
      </h2>
      <p className="text-[0.84rem]">
        Brands use the place of each scan to spot copied labels being sold in the wrong place.
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.8rem]">
        <dt className="text-muted">Shared with</dt>
        <dd className="m-0">The brand on the label you scan</dd>
        <dt className="text-muted">What</dt>
        <dd className="m-0">Your phone's position when you scan</dd>
        <dt className="text-muted">Kept for</dt>
        <dd className="m-0">12 months, then removed</dd>
      </dl>
      <Button onClick={onAllow}>Allow location</Button>
      <p className="text-[0.72rem] text-muted">
        Your browser will ask you to confirm. We ask on each scan, and you can change your mind in your browser's settings.
      </p>
    </section>
  );
}
