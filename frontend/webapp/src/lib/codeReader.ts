import type { DetectedCode } from './codeGuide';

/** Messages between the scanner and its DataMatrix worker. */
export interface CodeRequest {
  id: number;
  image: ImageData;
}

export type CodeResponse =
  | { kind: 'ready' }
  | { kind: 'failed' }
  | { kind: 'codes'; id: number; codes: DetectedCode[] };

export type ReaderState = 'loading' | 'ready' | 'failed';

export interface CodeReader {
  /** Resolves once the decoder is loaded, in the worker or here; rejects if it can't load at all. */
  ready: Promise<void>;
  find(image: ImageData): Promise<DetectedCode[]>;
  close(): void;
}

/** The decoder on the main thread: for browsers that can't start a module worker. */
function mainThreadReader(): CodeReader {
  const module = import('./dataMatrix');
  return {
    ready: module.then((m) => m.loadDataMatrixReader()).then(() => undefined),
    find: (image) => module.then((m) => m.findDataMatrices(image)),
    close: () => undefined,
  };
}

/**
 * A DataMatrix reader that runs in a Web Worker where it can, and on the main thread where it can't
 * (no Worker, no module workers, or the worker failed to load).
 */
export function createCodeReader(): CodeReader {
  if (typeof Worker !== 'function') return mainThreadReader();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./codeWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    return mainThreadReader();
  }

  let fallback: CodeReader | null = null;
  let nextId = 0;
  const pending = new Map<number, (codes: DetectedCode[]) => void>();
  const settle = () => {
    pending.forEach((resolve) => resolve([]));
    pending.clear();
  };

  const ready = new Promise<void>((resolve, reject) => {
    const switchToMainThread = () => {
      worker.terminate();
      settle();
      fallback ??= mainThreadReader();
      fallback.ready.then(resolve, reject);
    };
    worker.onerror = (event) => {
      event.preventDefault();
      switchToMainThread();
    };
    worker.onmessage = (event: MessageEvent<CodeResponse>) => {
      const message = event.data;
      if (message.kind === 'ready') resolve();
      else if (message.kind === 'failed') switchToMainThread();
      else {
        pending.get(message.id)?.(message.codes);
        pending.delete(message.id);
      }
    };
  });

  return {
    ready,
    find(image) {
      if (fallback) return fallback.find(image);
      const id = nextId++;
      return new Promise<DetectedCode[]>((resolve) => {
        pending.set(id, resolve);
        // The pixels are handed over, not copied: the caller reads a fresh frame each time.
        worker.postMessage({ id, image } satisfies CodeRequest, [image.data.buffer]);
      });
    },
    close() {
      worker.terminate();
      settle();
      fallback?.close();
    },
  };
}
