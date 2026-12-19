import { describe, expect, it } from 'vitest';
import { noteCapture, takeCaptureNote } from './captureNote';

describe('the capture note', () => {
  it('is read once, by the upload that follows the capture', () => {
    noteCapture('path=still auto torch=on(1.4)');
    expect(takeCaptureNote()).toBe('path=still auto torch=on(1.4)');
    expect(takeCaptureNote()).toBe('');
  });

  it('is kept short', () => {
    noteCapture('x'.repeat(500));
    expect(takeCaptureNote()).toHaveLength(200);
  });
});
