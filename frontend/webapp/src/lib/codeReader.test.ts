import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetectedCode } from './codeGuide';
import { createCodeReader } from './codeReader';

const found: DetectedCode[] = [{ text: 'ABCD', corners: [{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 9 }, { x: 1, y: 9 }] }];

vi.mock('./dataMatrix', () => ({
  loadDataMatrixReader: vi.fn(() => Promise.resolve()),
  findDataMatrices: vi.fn(() => Promise.resolve(found)),
}));

function image(): ImageData {
  return { data: new Uint8ClampedArray(16), width: 2, height: 2, colorSpace: 'srgb' } as ImageData;
}

/** A stand-in worker: the test decides what it says back. */
class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: Array<{ id: number }> = [];
  terminated = false;
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(message: { id: number }) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  say(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWorker.last = null;
});

describe('the DataMatrix reader', () => {
  it('reads on the main thread where there are no workers', async () => {
    vi.stubGlobal('Worker', undefined);
    const reader = createCodeReader();
    await reader.ready;
    expect(await reader.find(image())).toEqual(found);
  });

  it('sends frames to the worker and matches each answer to its frame', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const reader = createCodeReader();
    const worker = FakeWorker.last as FakeWorker;
    worker.say({ kind: 'ready' });
    await reader.ready;
    const first = reader.find(image());
    const second = reader.find(image());
    const [a, b] = worker.posted;
    worker.say({ kind: 'codes', id: b?.id, codes: found });
    worker.say({ kind: 'codes', id: a?.id, codes: [] });
    expect(await first).toEqual([]);
    expect(await second).toEqual(found);
  });

  it('moves to the main thread when the worker fails to start, without losing a frame in flight', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const reader = createCodeReader();
    const worker = FakeWorker.last as FakeWorker;
    const inFlight = reader.find(image());
    worker.onerror?.({ preventDefault: () => undefined } as ErrorEvent);
    await reader.ready;
    expect(worker.terminated).toBe(true);
    expect(await inFlight).toEqual([]);
    expect(await reader.find(image())).toEqual(found);
  });

  it('moves to the main thread when the decoder cannot load in the worker', async () => {
    vi.stubGlobal('Worker', FakeWorker);
    const reader = createCodeReader();
    (FakeWorker.last as FakeWorker).say({ kind: 'failed' });
    await reader.ready;
    expect(await reader.find(image())).toEqual(found);
  });
});
