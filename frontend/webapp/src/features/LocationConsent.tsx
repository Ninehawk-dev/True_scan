import { MapPin, MapPinOff } from 'lucide-react';
import { Button } from '../components/ui/Button';
import type { ConsentFailure } from '../hooks/useLocationConsent';
import { LocationSteps } from './LocationSteps';

interface LocationConsentProps {
  /** ask: explain and let the shopper allow. waiting: the browser's question is open. help: it did not work. */
  state: 'ask' | 'waiting' | 'help';
  failure?: ConsentFailure | null;
  onAllow: () => void;
  onRetry: () => void;
  onSkip: () => void;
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
          If your phone asks, choose <b>Allow</b>. This can take a few seconds.
        </p>
        <Button variant="ghost" onClick={onSkip}>
          Continue without location
        </Button>
      </section>
    );
  }

  if (state === 'help') {
    const blocked = failure === 'denied';
    // Once the browser has been told no, asking again shows nothing: going on comes first then.
    const goOn = (
      <Button key="skip" variant={blocked ? 'primary' : 'ghost'} onClick={onSkip}>
        Continue without location
      </Button>
    );
    const again = (
      <Button key="retry" variant={blocked ? 'ghost' : 'primary'} onClick={onRetry}>
        Try again
      </Button>
    );
    return (
      <section aria-labelledby="location-consent-title" className="flex flex-col gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
          <MapPinOff size={22} aria-hidden="true" />
        </span>
        <h2 id="location-consent-title" className="text-[1.15rem] font-semibold">
          {blocked ? 'Location is off for this page' : "We couldn't find your location"}
        </h2>
        <p className="text-[0.84rem]">
          {blocked
            ? 'You can check your product without it.'
            : failure === 'unavailable'
              ? "Your phone didn't give a position. Check that location (GPS) is on, then try again. You can also check without it."
              : 'It took too long. Move near a window or outside, then try again. You can also check without it.'}
        </p>
        {blocked ? [goOn, again] : [again, goOn]}
        {blocked && (
          <>
            <p className="mt-1 text-[0.8rem] text-muted">To switch location on for this page:</p>
            <LocationSteps />
          </>
        )}
        <p className="text-[0.72rem] text-muted">
          You will still see your result. The brand is told that this scan came without a location.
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
        Share your location?
      </h2>
      <p className="text-[0.84rem]">
        It helps the brand see where its packs are checked. If you say no, you can still check your product.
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
