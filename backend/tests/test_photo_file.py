"""A photo file is read in its own colours: an iPhone's "Display P3" photo like the sRGB photo of the same label."""
import io
import struct

import cv2
import numpy as np
import pytest
from PIL import Image, ImageCms

import cdp_engine
import photo_file
from tests.test_matrix_verify import _label_photo, _run


def _fixed(*values):
    return b"".join(struct.pack(">i", round(v * 65536)) for v in values)


def _wide_profile() -> bytes:
    """A display profile with the P3 primaries, made here: no phone maker's file is copied into the tests."""
    xyz = lambda *v: b"XYZ \0\0\0\0" + _fixed(*v)
    words = b"desc\0\0\0\0" + struct.pack(">I", 5) + b"Wide\0" + b"\0" * 78
    tags = {b"desc": words, b"cprt": b"text\0\0\0\0none\0", b"wtpt": xyz(0.9642, 1.0, 0.8249),
            b"rXYZ": xyz(0.51512, 0.24120, -0.00105), b"gXYZ": xyz(0.29198, 0.69225, 0.04189), b"bXYZ": xyz(0.15710, 0.06657, 0.78407)}
    for name in (b"rTRC", b"gTRC", b"bTRC"):
        tags[name] = b"curv\0\0\0\0" + struct.pack(">IH", 1, round(2.2 * 256))
    table, body, at = struct.pack(">I", len(tags)), b"", 128 + 4 + 12 * len(tags)
    for name, data in tags.items():
        data += b"\0" * (-len(data) % 4)
        table += name + struct.pack(">II", at + len(body), len(data))
        body += data
    head = (struct.pack(">I", at + len(body)) + b"\0\0\0\0" + b"\x02\x10\0\0" + b"mntrRGB XYZ " + struct.pack(">6H", 2027, 1, 2, 0, 0, 0)
            + b"acsp" + b"\0" * 28 + _fixed(0.9642, 1.0, 0.8249))
    return head + b"\0" * (128 - len(head)) + table + body


WIDE = _wide_profile()


def _as_a_phone_stores_it(bgr):
    """The same colours, written with the wide profile's numbers."""
    change = ImageCms.buildTransform(ImageCms.createProfile("sRGB"), ImageCms.ImageCmsProfile(io.BytesIO(WIDE)), "RGB", "RGB")
    return ImageCms.applyTransform(Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)), change)


@pytest.fixture()
def colours():
    """Patches like the label's inks and its paper, none of them outside sRGB."""
    inks = [(190, 60, 60), (60, 130, 80), (60, 80, 150), (225, 222, 215), (40, 40, 42), (150, 140, 128)]
    return np.repeat(np.repeat(np.uint8([[c[::-1] for c in inks]] * 2), 40, axis=0), 40, axis=1)


def test_a_wide_colour_photo_reads_as_the_colours_it_was_taken_in(colours, tmp_path):
    path = str(tmp_path / "iphone.png")
    _as_a_phone_stores_it(colours).save(path, icc_profile=WIDE)
    ignored = cv2.imread(path).astype(int)
    assert abs(ignored - colours).max() > 10                          # what the engine saw until now: weaker colours
    assert abs(photo_file.read_photo(path).astype(int) - colours).max() <= 2


@pytest.mark.parametrize("profile", [None, "srgb", b"not a profile", b"x" * (photo_file.MAX_PROFILE_BYTES + 1)])
def test_every_other_photo_keeps_its_exact_numbers(colours, tmp_path, profile):
    if profile == "srgb":
        profile = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    path = str(tmp_path / "photo.jpg")
    Image.fromarray(cv2.cvtColor(colours, cv2.COLOR_BGR2RGB)).save(path, quality=92, **({"icc_profile": profile} if profile else {}))
    assert np.array_equal(photo_file.read_photo(path), cv2.imread(path))


def test_a_turned_photo_is_still_turned_the_right_way_up(tmp_path):
    exif = Image.Exif()
    exif[0x0112] = 6
    wide = np.zeros((20, 50, 3), np.uint8)
    wide[:, :10] = (40, 60, 200)
    path = str(tmp_path / "turned.jpg")
    _as_a_phone_stores_it(wide).save(path, quality=95, icc_profile=WIDE, exif=exif)
    assert photo_file.read_photo(path).shape == cv2.imread(path).shape == (50, 20, 3)


def test_a_file_that_is_not_a_photo_is_none(tmp_path):
    path = tmp_path / "x.jpg"
    path.write_bytes(b"hello")
    assert photo_file.read_photo(str(path)) is None


def test_an_original_from_an_iphones_own_camera_measures_like_the_same_photo_in_ordinary_colours(world, db, tmp_path):
    """26 Dec 18:19: an original from the phone's own camera app was answered "Copy suspected". Its red was read a
    fifth too weak."""
    ordinary = _label_photo(_run(world, db)[0], tmp_path)
    wide = str(tmp_path / "wide.png")
    _as_a_phone_stores_it(cv2.imread(ordinary)).save(wide, icc_profile=WIDE)
    a, b = (cdp_engine.verify_pattern(p, uploads_dir=str(tmp_path)) for p in (ordinary, wide))
    assert b["verdict"] == "AUTHENTIC" and b["matrix"]["status"] == "ok"
    for name, near in (("pm_red_C", 2.5), ("pm_copy_red", 2.5), ("pm_green_L", 1.5), ("pm_key_tint", 0.03)):
        assert abs(a["matrix"][name] - b["matrix"][name]) < near, name
