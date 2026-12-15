"""Fine-detail measures of a label's printed pattern, taken from the crop the pipeline already made.

Copying flattens a printed pattern's micro-texture, and the engine's four scores miss this on
some prints, so the calibration "image" model measures it directly. These measures used to live
only in the calibration section, which meant a published image model could never judge a live
scan (it was never given them). They live here so both paths measure the same way.

Read-only: nothing here changes the verification pipeline.
"""
import os
from typing import Optional

import config


def texture_of(result: dict) -> Optional[dict]:
    """The texture measures for one verification result, or None when its crop cannot be read."""
    import cv2
    import numpy as np

    name = result.get("roi_filename") or result.get("aligned_filename")
    if not name:
        return None
    image = cv2.imread(os.path.join(config.UPLOADS_DIR, name))
    if image is None:
        return None
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32)
    spectrum = np.fft.fftshift(np.abs(np.fft.fft2(gray - gray.mean())))
    height, width = gray.shape
    yy, xx = np.ogrid[:height, :width]
    radius = np.sqrt((yy - height // 2) ** 2 + (xx - width // 2) ** 2) / (min(height, width) / 2)
    total = float(spectrum.sum()) + 1e-9
    detail = gray - cv2.GaussianBlur(gray, (0, 0), 2)
    return {
        "high_freq": round(float(spectrum[radius > 0.5].sum() / total), 6),
        "mid_freq": round(float(spectrum[(radius > 0.2) & (radius <= 0.5)].sum() / total), 6),
        "local_contrast": round(float(np.mean(cv2.GaussianBlur(detail ** 2, (0, 0), 4) ** 0.5)), 4),
        "roi_px": int(min(gray.shape)),
    }
