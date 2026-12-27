import { usesPhoneCamera } from '../lib/phoneCamera';
import { LabelCapture } from './LabelCapture';
import { PhoneCamera } from './PhoneCamera';

interface LabelPhotoProps {
  onCapture: (photo: Blob) => void;
}

/** Photographs a SecureCode the way this phone does it best: an iPhone's own camera, a live scanner elsewhere. */
export function LabelPhoto({ onCapture }: LabelPhotoProps) {
  return usesPhoneCamera() ? <PhoneCamera onCapture={onCapture} /> : <LabelCapture onCapture={onCapture} />;
}
