/// <reference lib="webworker" />
import { findDataMatrices, loadDataMatrixReader } from './dataMatrix';
import type { CodeRequest, CodeResponse } from './codeReader';

/** Runs zxing off the main thread, so the camera preview and the page stay smooth while it searches. */
const scope = self as unknown as DedicatedWorkerGlobalScope;

loadDataMatrixReader().then(
  () => scope.postMessage({ kind: 'ready' } satisfies CodeResponse),
  () => scope.postMessage({ kind: 'failed' } satisfies CodeResponse),
);

scope.onmessage = (event: MessageEvent<CodeRequest>) => {
  const { id, image } = event.data;
  findDataMatrices(image).then(
    (codes) => scope.postMessage({ kind: 'codes', id, codes } satisfies CodeResponse),
    () => scope.postMessage({ kind: 'codes', id, codes: [] } satisfies CodeResponse),
  );
};
