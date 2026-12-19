import { prepareZXingModule, readBarcodes, type ReadResult } from 'zxing-wasm/reader';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { DetectedCode } from './codeGuide';

/**
 * Finds the DataMatrix codes of a classic SecureCode with zxing-cpp (the engine's decoder family).
 * Shared by the scan worker and by the main-thread fallback, so both read the same way.
 */

let ready: Promise<unknown> | null = null;

/** Loads the decoder once, served from this site rather than the library's default CDN. */
export function loadDataMatrixReader(): Promise<unknown> {
  ready ??= prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? zxingWasmUrl : prefix + path) },
    fireImmediately: true,
  });
  return ready;
}

export async function findDataMatrices(image: ImageData): Promise<DetectedCode[]> {
  const results: ReadResult[] = await readBarcodes(image, {
    formats: ['DataMatrix'],
    tryHarder: true,
    maxNumberOfSymbols: 4,
  });
  return results
    .filter((result) => result.isValid)
    .map((result) => {
      const { topLeft, topRight, bottomRight, bottomLeft } = result.position;
      return { text: result.text, corners: [topLeft, topRight, bottomRight, bottomLeft] };
    });
}
