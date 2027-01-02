"""Reading a photo file in the colours it was taken in.

A photo file may carry a colour profile, which says what its numbers mean. iPhones (and some Android phones)
save in "Display P3": the same red is stored as smaller numbers than in ordinary sRGB. cv2.imread ignores the
profile, so every colour of such a photo looked weaker than it was, as on a copy: an original was answered
"Copy suspected" (26 Dec). Photos sent by the live scanner are sRGB already; this is for the phone's own camera
app and for uploads.
"""
from __future__ import annotations

import io
from functools import lru_cache

import cv2
import numpy as np

# A phone's or a screen's profile is a few kilobytes. Anything much larger is a printing profile or junk.
MAX_PROFILE_BYTES = 256 * 1024
# A profile that moves no colour by more than this many levels (of 255) is sRGB under another name: those photos
# keep their exact numbers, so nothing changes for them.
SAME_AS_SRGB = 3
_ROWS = 512                # converted in strips, so a large photo needs little extra memory


@lru_cache(maxsize=8)
def _to_srgb(profile: bytes):
    """The conversion from this profile to sRGB, or None when there is nothing to convert."""
    from PIL import Image, ImageCms
    source = ImageCms.ImageCmsProfile(io.BytesIO(profile))
    if source.profile.xcolor_space.strip() != "RGB":
        return None
    change = ImageCms.buildTransform(source, ImageCms.createProfile("sRGB"), "RGB", "RGB",
                                     renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC)
    steps = np.array([0, 64, 128, 192, 255], np.uint8)
    colours = np.stack(np.meshgrid(steps, steps, steps), axis=-1).reshape(1, -1, 3)
    moved = np.asarray(ImageCms.applyTransform(Image.fromarray(colours), change)).astype(int) - colours
    return change if np.abs(moved).max() > SAME_AS_SRGB else None


def read_photo(path: str):
    """The photo as sRGB in OpenCV's BGR order, turned the right way up; None when it isn't an image. A profile
    that can't be used leaves the photo as cv2.imread gives it."""
    photo = cv2.imread(path)
    if photo is None:
        return None
    try:
        from PIL import Image, ImageCms
        with Image.open(path) as header:                # reads the header only
            profile = header.info.get("icc_profile")
        if not profile or len(profile) > MAX_PROFILE_BYTES:
            return photo
        change = _to_srgb(bytes(profile))
        if change is None:
            return photo
        fixed = np.empty_like(photo)
        for y in range(0, photo.shape[0], _ROWS):
            strip = Image.fromarray(cv2.cvtColor(photo[y:y + _ROWS], cv2.COLOR_BGR2RGB))
            fixed[y:y + _ROWS] = cv2.cvtColor(np.asarray(ImageCms.applyTransform(strip, change)), cv2.COLOR_RGB2BGR)
        return fixed
    except Exception as exc:              # an odd file from some phone must never stop a check
        print(f"[PHOTO] colour profile not used ({type(exc).__name__})")
        return photo
