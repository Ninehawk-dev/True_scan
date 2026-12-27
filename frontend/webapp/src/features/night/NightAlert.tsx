import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStartScan } from '../../hooks/useStartScan';
import { useVerificationService } from '../../hooks/useVerificationService';
import { formatTimes } from '../../lib/format';
import type { ResultReason, ResultState, VerificationResult } from '../../lib/types';
import { AlertMark } from './marks';
import { useNightShell } from './useNightShell';
import { useVerdictLanding } from './useVerdictLanding';

type AlertState = Exclude<ResultState, 'registered'>;

interface AlertWords {
  heading: string;
  /** The one line under the heading. */
  reason: (brand: string) => string;
  /** The value of the "Code status" row. */
  status: string;
  /** What to do, when the check was made from a photo. */
  advicePhoto: string;
  /** What to do, when the code was typed in. */
  adviceCode: string;
}

const RETRY_ADVICE =
  "Glare, blur or a worn label can stop a real pack from matching. Scan again in good light. If it still doesn't match, report it so the brand can check.";
const REPORT_ADVICE = "Don't rely on this product yet. Keep it and the receipt, then report it so the brand can act.";

/** Words for each way a check can fail. None of them says the product is fake: that is not known. */
const WORDS: Record<AlertState, AlertWords> = {
  not_confirmed: {
    heading: 'Could not verify',
    reason: () => "The print didn't match closely enough",
    status: 'Print not confirmed',
    advicePhoto: RETRY_ADVICE,
    adviceCode: REPORT_ADVICE,
  },
  not_active: {
    heading: 'Not active yet',
    reason: (brand) => `${brand} hasn't activated this code yet`,
    status: 'Not active',
    advicePhoto:
      "The brand hasn't confirmed this label as printed and sent out. Ask the seller where the pack came from, and report it so the brand can check.",
    adviceCode: REPORT_ADVICE,
  },
  withdrawn: {
    heading: 'Could not verify',
    reason: () => 'This code has been withdrawn',
    status: 'Withdrawn',
    advicePhoto: REPORT_ADVICE,
    adviceCode: REPORT_ADVICE,
  },
  not_registered: {
    heading: 'Could not verify',
    reason: () => "This code isn't in the brand's registry",
    status: 'Not found',
    advicePhoto: RETRY_ADVICE,
    adviceCode: REPORT_ADVICE,
  },
};

const DAYLIGHT_ADVICE =
  "Scan again in daylight, holding the phone steady about 10–15 cm from the label. If it still can't be checked, report it so the brand can look.";

/** When the label itself looks copied (no colour, colours unreadable, print unlike the record). */
const COPY_HEADING = 'Copy suspected';
const COPY_ADVICE =
  "This label looks like a copy. Don't rely on this product yet: keep it and the receipt, and report it so the brand can check. A badly worn or wet label can look like this too.";

/**
 * Words for the server's reason (backend scan_decision.py), when it gave one. Each says what was
 * seen on the label. Where the label looks copied the heading says so; it never says the product is
 * fake, which a phone photo cannot prove.
 */
const REASON_WORDS: Partial<Record<ResultReason, Omit<AlertWords, 'heading' | 'adviceCode'> & { heading?: string }>> = {
  label_not_found: {
    reason: () => "We couldn't find the label in the photos",
    status: 'Label not found',
    advicePhoto: DAYLIGHT_ADVICE,
  },
  no_clear_photo: {
    reason: () => "We couldn't get a clear photo of the label",
    status: 'No clear photo',
    advicePhoto: DAYLIGHT_ADVICE,
  },
  colours_missing: {
    heading: COPY_HEADING,
    reason: () => "The label's colours are missing, as on a black-and-white copy",
    status: 'Colours missing',
    advicePhoto: COPY_ADVICE,
  },
  colours_unreadable: {
    heading: COPY_HEADING,
    reason: () => "The label's colours don't read like an original print",
    status: 'Colours unreadable',
    advicePhoto: COPY_ADVICE,
  },
  print_mismatch: {
    heading: COPY_HEADING,
    reason: () => "The print doesn't match the brand's record",
    status: 'Print not confirmed',
    advicePhoto: COPY_ADVICE,
  },
  print_pale: {
    heading: COPY_HEADING,
    reason: () => "The label's pattern printed paler than an original print",
    status: 'Print too pale',
    advicePhoto: COPY_ADVICE,
  },
  // Not worded as a copy: a shopper with two packs to hand can open one's QR and scan the other.
  codes_differ: {
    reason: () => 'The QR you opened and the SecureCode you scanned belong to two different labels',
    status: 'Codes differ',
    advicePhoto:
      "Open the QR on this pack again, then scan the SecureCode printed beside it. If the two still don't belong together, report it so the brand can look.",
  },
};

/** The result when a code could not be confirmed, in the calibrated demo's materials. A shopper is never told the product is fake. */
export function NightAlert({ result }: { result: VerificationResult }) {
  const navigate = useNavigate();
  const startScan = useStartScan();
  const badge = useRef<HTMLSpanElement>(null);
  useNightShell();
  const notFound = result.verdict === 'not_found';
  // A photo check can fail on a real pack (glare, blur, wear), so it asks for a rescan first.
  const photoCheck = useVerificationService().mode === 'photo';
  const stateWords = WORDS[result.state === 'registered' ? 'not_confirmed' : result.state];
  const reasonWords = result.state === 'not_confirmed' && result.reason ? REASON_WORDS[result.reason] : undefined;
  // A reason only comes from a photo check, so its own advice applies whichever way the scan began.
  const words: AlertWords = reasonWords
    ? { ...stateWords, ...reasonWords, adviceCode: reasonWords.advicePhoto }
    : stateWords;
  const reason = words.reason(result.product?.brand ?? 'The brand');

  const { landing } = useVerdictLanding('bad', words.heading, reason, badge);

  return (
    <div className={landing ? 'night night-hold' : 'night night-rise'}>
      <div className="night-alert-head">
        <span className="night-alert-mark" role="img" aria-label={words.heading}>
          <span className="night-mark-slot" ref={badge}>
            <AlertMark size={46} />
          </span>
        </span>
        <h1>{words.heading}</h1>
        <p className="night-sub">{reason}</p>
      </div>

      <div className="night-body">
        <div className="night-why">
          <p className="night-sub-strong">Why you're seeing this</p>
          <div className="row">
            <span>Code status</span>
            <b className="night-bad-ink">{words.status}</b>
          </div>
          {result.scanCount > 0 && (
            <div className="row">
              <span>Times scanned</span>
              <b>{formatTimes(result.scanCount)}</b>
            </div>
          )}
          {result.lastLocation && (
            <div className="row">
              <span>Last location</span>
              <b>{result.lastLocation}</b>
            </div>
          )}
          {result.flags.length > 0 && (
            <ul>
              {result.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          )}
        </div>

        {/* A code that exists still claims to be something: say what, without vouching for it. */}
        {!notFound && result.product && (
          <div className="night-card night-row">
            <div>
              <p className="night-note">This code is registered to</p>
              <p className="night-sub-strong">
                {result.product.name}
                {result.product.volume ? ` ${result.product.volume}` : ''}
              </p>
            </div>
            <span className="night-brandline">{result.product.brand}</span>
          </div>
        )}

        <div className="night-card night-pad">
          <p className="night-sub-strong">What to do</p>
          <p className="night-note">{photoCheck ? words.advicePhoto : words.adviceCode}</p>
        </div>

        <div className="night-actions">
          <button
            type="button"
            className="night-btn night-btn-bad"
            onClick={() => navigate(`/report?code=${encodeURIComponent(result.code)}`)}
          >
            Report this product
          </button>
          <button type="button" className="night-btn night-btn-wire" onClick={() => startScan()}>
            Try scanning again
          </button>
        </div>
      </div>
    </div>
  );
}
