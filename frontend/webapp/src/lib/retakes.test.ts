import { afterEach, describe, expect, it, vi } from 'vitest';
import { endScan, lastRetake, noteRetake, RetakeError, retakesSoFar, scanSessionId } from './retakes';

afterEach(() => vi.useRealTimers());

describe('the scan going on in this tab', () => {
  it('survives a reload: same scan, same count, same advice', async () => {
    const id = scanSessionId();
    noteRetake(new RetakeError('Move closer.', { reason: 'photo_far', tryNo: 1, maxTries: 3 }));
    vi.resetModules();
    const reloaded = await import('./retakes');
    expect(reloaded.scanSessionId()).toBe(id);
    expect(reloaded.retakesSoFar()).toBe(1);
    expect(reloaded.lastRetake()).toEqual({ advice: 'Move closer.', reason: 'photo_far', tryNo: 1, maxTries: 3 });
  });

  it('ends with an answer, or after the 15 minutes the server gives it', () => {
    vi.useFakeTimers();
    const first = scanSessionId();
    noteRetake({ advice: 'Again.' });
    vi.advanceTimersByTime(16 * 60 * 1000);
    expect(lastRetake()).toBeNull();
    const second = scanSessionId();
    expect(second).not.toBe(first);
    noteRetake({ advice: 'Again.' });
    endScan();
    expect(retakesSoFar()).toBe(0);
    expect(scanSessionId()).not.toBe(second);
  });

  it('ignores anything in the tab that is not a scan', () => {
    for (const junk of ['{', '[]', '{"id":1}', '{"id":"s","retakes":1,"at":1,"last":{"advice":5}}']) {
      sessionStorage.setItem('truescan.scan', junk);
      expect(lastRetake()).toBeNull();
      expect(retakesSoFar()).toBe(0);
    }
  });
});
