import { MapPin } from 'lucide-react';
import { Button } from '../components/ui/Button';

interface LocationConsentProps {
  onAllow: () => void;
  onDecline: () => void;
}

/** Asked once per device, before the first scan. The browser shows its own prompt after "Allow". */
export function LocationConsent({ onAllow, onDecline }: LocationConsentProps) {
  return (
    <section aria-labelledby="location-consent-title" className="flex flex-col gap-3">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
        <MapPin size={22} aria-hidden="true" />
      </span>
      <h2 id="location-consent-title" className="text-[1.15rem] font-semibold">
        Share your location for checks on this phone?
      </h2>
      <p className="text-[0.84rem]">
        Brands use the exact location of each scan to spot copied labels being sold in the wrong place.
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[0.8rem]">
        <dt className="text-muted">Shared with</dt>
        <dd className="m-0">The brand on the label you scan</dd>
        <dt className="text-muted">What</dt>
        <dd className="m-0">Your phone's GPS position when you scan</dd>
        <dt className="text-muted">Kept for</dt>
        <dd className="m-0">12 months</dd>
      </dl>
      <Button onClick={onAllow}>Allow and scan</Button>
      <Button variant="ghost" onClick={onDecline}>
        Scan without location
      </Button>
      <p className="text-[0.72rem] text-muted">
        We only ask once on this phone. Your browser will also ask for permission, and you can change it later in its
        settings.
      </p>
    </section>
  );
}
