import { cx } from '../lib/cx';
import type { Box } from '../lib/colourGuide';

interface CodeBoxProps {
  /** Where the SecureCode is, in percent of the picture. */
  box: Box;
  /** Everything is right and the photo is about to be taken. */
  ready: boolean;
}

const MOVE = 'motion-safe:transition-all motion-safe:duration-200 motion-safe:ease-linear';

/**
 * The box round the SecureCode: broken while something has to change, solid when it is right. White on a
 * dark edge, so it shows on any label; never green or red, which only an answer may be. Decorative: the
 * line under the picture says the same in words.
 */
export function CodeBox({ box, ready }: CodeBoxProps) {
  const shape = { x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0, rx: 1.5, fill: 'none' };
  return (
    <svg
      aria-hidden="true"
      data-testid="code-box"
      data-ready={ready}
      className="absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <rect {...shape} className={cx('stroke-black/60', MOVE)} strokeWidth={ready ? 9 : 5} vectorEffect="non-scaling-stroke" />
      <rect
        {...shape}
        className={cx('stroke-white', MOVE)}
        strokeWidth={ready ? 5 : 2.5}
        strokeDasharray={ready ? undefined : '9 7'}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
