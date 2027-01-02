import { CameraOff } from 'lucide-react';
import { Button } from '../components/ui/Button';
import type { LiveProblem } from '../lib/capturePath';

interface LiveHelpProps {
  problem: LiveProblem;
  onRetry: () => void;
}

const TITLE: Partial<Record<LiveProblem, string>> = {
  denied: 'The camera is blocked for this page',
  no_camera: "This browser can't open the camera",
};
const ADVICE: Partial<Record<LiveProblem, string>> = {
  denied: 'The scanner needs the camera. Allow it, then try again.',
  no_camera: 'Open this page in Safari, then scan again.',
};

/** An iPhone on which the live scanner didn't start: what to do about it, and another go. Its own camera is never opened. */
export function LiveHelp({ problem, onRetry }: LiveHelpProps) {
  return (
    <section aria-labelledby="live-help-title" className="flex flex-col gap-3">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-fill-2 text-ink">
        <CameraOff size={22} aria-hidden="true" />
      </span>
      <h2 id="live-help-title" className="text-[1.15rem] font-semibold">
        {TITLE[problem] ?? "The camera didn't start"}
      </h2>
      <p role="status" className="text-[0.84rem]">
        {ADVICE[problem] ?? 'Close any other app that uses the camera, then try again.'}
      </p>
      <Button onClick={onRetry}>Try again</Button>
      {problem === 'denied' && (
        <>
          <p className="mt-1 text-[0.8rem] text-muted">To allow the camera:</p>
          <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[0.8rem]">
            <li>
              In Safari, tap <b>aA</b> in the address bar, then <b>Website Settings</b>, then <b>Camera</b>, and choose <b>Allow</b>.
            </li>
            <li>
              In Chrome, open the iPhone's <b>Settings</b>, then <b>Chrome</b>, and switch <b>Camera</b> on.
            </li>
          </ol>
        </>
      )}
    </section>
  );
}
