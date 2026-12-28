import { BarcodeFormat, BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { DecodeHintType } from '@zxing/library';
import { CameraOff, Flashlight, FlashlightOff, Images, Keyboard, SwitchCamera } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui/Button';
import { cx } from '../lib/cx';
import { ScanReticle } from './ScanReticle';

type CameraStatus =
  | { kind: 'starting' }
  | { kind: 'scanning'; torchAvailable: boolean }
  | { kind: 'denied' }
  | { kind: 'unavailable'; reason: string };

interface CameraScannerProps {
  /** Called once with the raw decoded text; scanning stops first. */
  onDetected: (code: string) => void;
  onManualEntry: () => void;
}

// Spec §2: QR plus common 1D barcodes. Limiting formats keeps the decoder from
// running every reader (Aztec, PDF417, Micro QR…) on every frame, which costs
// CPU on phones and floods the console with NotFound warnings.
const SCAN_HINTS = new Map<DecodeHintType, unknown>([
  [
    DecodeHintType.POSSIBLE_FORMATS,
    [
      BarcodeFormat.QR_CODE,
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
    ],
  ],
]);

const TOOL_BUTTON =
  'grid h-[46px] w-[46px] place-items-center rounded-full border border-line-strong bg-panel text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40';

/** Live QR / barcode scanning with @zxing/browser (spec §5), plus decode-from-photo. */
export function CameraScanner({ onDetected, onManualEntry }: CameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const detectedRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [status, setStatus] = useState<CameraStatus>({ kind: 'starting' });
  const [torchOn, setTorchOn] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    onDetectedRef.current = onDetected;
  });

  const getReader = () => {
    readerRef.current ??= new BrowserMultiFormatReader(SCAN_HINTS, { delayBetweenScanAttempts: 150 });
    return readerRef.current;
  };

  const handleCode = useCallback((text: string) => {
    if (detectedRef.current) return;
    detectedRef.current = true;
    controlsRef.current?.stop();
    onDetectedRef.current(text);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!window.isSecureContext) {
      setStatus({ kind: 'unavailable', reason: 'The camera needs a secure (HTTPS) connection.' });
      return;
    }
    if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      setStatus({ kind: 'unavailable', reason: "This browser can't use the camera." });
      return;
    }

    let cancelled = false;
    setStatus({ kind: 'starting' });
    setTorchOn(false);

    // Deferred a tick: React's dev double-mount cancels this timer instead of
    // opening two camera streams on the same <video>.
    const timer = window.setTimeout(() => {
      getReader()
        .decodeFromConstraints({ video: { facingMode: { ideal: facing } }, audio: false }, video, (result) => {
          if (result) handleCode(result.getText());
        })
        .then((controls) => {
          if (cancelled) {
            controls.stop();
            return;
          }
          controlsRef.current = controls;
          setStatus({ kind: 'scanning', torchAvailable: typeof controls.switchTorch === 'function' });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const name = error instanceof DOMException ? error.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') {
            setStatus({ kind: 'denied' });
          } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
            setStatus({ kind: 'unavailable', reason: 'No camera was found on this device.' });
          } else {
            setStatus({ kind: 'unavailable', reason: "The camera couldn't be started." });
          }
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [facing, handleCode]);

  const toggleTorch = async () => {
    const controls = controlsRef.current;
    if (!controls?.switchTorch) return;
    try {
      await controls.switchTorch(!torchOn);
      setTorchOn(!torchOn);
    } catch {
      setMessage("The flashlight couldn't be switched on this camera.");
    }
  };

  const decodePhoto = async (file: File) => {
    const url = URL.createObjectURL(file);
    setMessage('Reading the photo…');
    try {
      const result = await getReader().decodeFromImageUrl(url);
      setMessage('');
      handleCode(result.getText());
    } catch {
      setMessage('No code found in that photo. Try a sharper, closer shot.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const cameraBlocked = status.kind === 'denied' || status.kind === 'unavailable';
  const torchAvailable = status.kind === 'scanning' && status.torchAvailable;

  return (
    <div>
      <div className="relative grid h-[340px] place-items-center overflow-hidden rounded-2xl bg-shade">
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label="Camera preview"
          className={cx('absolute inset-0 h-full w-full object-cover', status.kind !== 'scanning' && 'invisible')}
        />
        {cameraBlocked ? (
          <div role="alert" className="relative flex max-w-[270px] flex-col items-center gap-3 px-4 text-center text-white">
            <CameraOff size={32} aria-hidden="true" />
            <p className="text-[0.95rem] font-semibold">
              {status.kind === 'denied' ? 'Camera access is blocked' : 'Camera unavailable'}
            </p>
            <p className="text-[0.78rem] text-muted">
              {status.kind === 'denied'
                ? 'Allow camera access in your browser settings, or enter the code printed on the pack.'
                : `${status.reason} You can enter the code printed on the pack instead.`}
            </p>
            <Button variant="ghost" onClick={onManualEntry}>
              <Keyboard size={18} aria-hidden="true" />
              Enter code manually
            </Button>
          </div>
        ) : (
          <>
            <ScanReticle sweep={status.kind === 'scanning'} className="h-[210px] w-[210px]" />
            <p aria-live="polite" className="absolute inset-x-0 bottom-4 px-4 text-center text-[0.74rem] text-muted">
              {status.kind === 'starting' ? 'Starting camera…' : 'Point at the SecureCode — it scans automatically'}
            </p>
          </>
        )}
      </div>

      <div className="mt-4 flex justify-center gap-[22px]">
        <button
          type="button"
          onClick={() => void toggleTorch()}
          disabled={!torchAvailable}
          aria-pressed={torchAvailable ? torchOn : undefined}
          aria-label="Flashlight"
          title={torchAvailable ? undefined : 'Flashlight not supported on this camera'}
          className={TOOL_BUTTON}
        >
          {torchOn ? <FlashlightOff size={20} aria-hidden="true" /> : <Flashlight size={20} aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Scan a code from a photo"
          className={TOOL_BUTTON}
        >
          <Images size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => setFacing((side) => (side === 'environment' ? 'user' : 'environment'))}
          disabled={cameraBlocked}
          aria-label="Switch camera"
          className={TOOL_BUTTON}
        >
          <SwitchCamera size={20} aria-hidden="true" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void decodePhoto(file);
          }}
        />
      </div>
      <p aria-live="polite" className="mt-2 min-h-[1.2em] text-center text-[0.76rem] text-muted">
        {message}
      </p>
    </div>
  );
}
