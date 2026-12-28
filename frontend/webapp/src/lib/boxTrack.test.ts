import { describe, expect, it } from 'vitest';
import { followBox, NO_BOX } from './boxTrack';
import type { Box } from './colourGuide';

const at = (x: number, y = 30, side = 35): Box => ({ x0: x, y0: y, x1: x + side, y1: y + side });
const shown = followBox(NO_BOX, at(30), 1000);

describe('the box round the SecureCode', () => {
  it('appears where the label is first seen', () => {
    expect(shown.box).toEqual(at(30));
  });

  it('does not move for a tremble, not even to be redrawn', () => {
    expect(followBox(shown, at(31), 1200).box).toBe(shown.box);
  });

  it('glides towards a small move and follows a large one', () => {
    expect(followBox(shown, at(34), 1200).box?.x0).toBeCloseTo(31.4);
    expect(followBox(shown, at(50), 1200).box?.x0).toBeCloseTo(46);
  });

  it('outlives a missed look, and goes when the label has', () => {
    expect(followBox(shown, null, 1400).box).toBe(shown.box);
    expect(followBox(shown, null, 1600).box).toBeNull();
  });
});
