import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';

/** Renders page 1 of a PDF the engine built the way it builds a print file, so the preview shows what will print. */
export default function PdfPreview({ bytes, label, maxWidth = 460 }: { bytes: ArrayBuffer | null; label: string; maxWidth?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [pages, setPages] = useState(0);

  useEffect(() => {
    if (!bytes) {
      setStatus('idle');
      return;
    }
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setStatus('loading');
    (async () => {
      try {
        const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
        const doc = await task.promise;
        if (cancelled) return;
        setPages(doc.numPages);
        const page = await doc.getPage(1);
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: (maxWidth * dpr) / base.width });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        canvas.style.width = `${maxWidth}px`;
        await page.render({ canvas, viewport }).promise;
        if (!cancelled) setStatus('ready');
      } catch {
        if (!cancelled) setStatus('failed');
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [bytes, maxWidth]);

  if (!bytes) return null;
  return (
    <figure style={{ margin: 0, display: 'grid', gap: 8, justifyItems: 'center' }}>
      <canvas ref={canvasRef} style={{ border: '1px solid var(--line)', background: '#fff', maxWidth: '100%' }} aria-label={label} />
      <figcaption className="small muted">
        {status === 'loading' ? 'Rendering the sheet…' : null}
        {status === 'failed' ? "Couldn't draw the preview here — download the file to check it." : null}
        {status === 'ready' ? `${label}${pages > 1 ? ` · sheet 1 of ${pages}` : ''}` : null}
      </figcaption>
    </figure>
  );
}
