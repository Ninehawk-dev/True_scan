"""Where packaging artwork PDFs are kept when there is no Cloudinary account."""
import os

import pytest

import config
import database


@pytest.fixture
def online(monkeypatch, tmp_path):
    """The app thinks it is online (as in production) with no Cloudinary credentials, data in tmp_path."""
    monkeypatch.setattr(database, "_offline", False)
    monkeypatch.setattr(config, "DATA_DIR", str(tmp_path))
    for name in ("CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"):
        monkeypatch.setattr(config, name, "")
    src = tmp_path / "in.pdf"
    src.write_bytes(b"%PDF-1.4 artwork")
    return src


def test_without_cloudinary_or_the_switch_the_upload_says_what_to_do(online, monkeypatch):
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", False)
    with pytest.raises(RuntimeError, match="File storage isn't set up"):
        database.upload_raw_file(str(online), folder="phonecdp/artwork", public_id="a.pdf")


def test_with_the_switch_the_pdf_is_kept_privately_and_read_back(online, monkeypatch, tmp_path):
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", True)
    stored = database.upload_raw_file(str(online), folder="phonecdp/artwork", public_id="artwork_1.pdf")
    assert stored["secure_url"] == "local-private://phonecdp/artwork/artwork_1.pdf"
    assert os.path.isfile(tmp_path / "private_files" / "phonecdp" / "artwork" / "artwork_1.pdf")
    assert not os.path.exists(tmp_path / "localcdn")          # the publicly served store is not used

    back = tmp_path / "back.pdf"
    database.download_raw_file(stored["public_id"], stored["secure_url"], str(back))
    assert back.read_bytes() == b"%PDF-1.4 artwork"


def test_a_name_cannot_climb_out_of_the_store(online, monkeypatch, tmp_path):
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", True)
    stored = database.upload_raw_file(str(online), folder="phonecdp/artwork", public_id="../../escape.pdf")
    assert stored["public_id"] == "phonecdp/artwork/escape.pdf"
    assert os.path.isfile(tmp_path / "private_files" / "phonecdp" / "artwork" / "escape.pdf")
    with pytest.raises(FileNotFoundError):
        database.download_raw_file("x", "local-private://../../in.pdf", str(tmp_path / "out.pdf"))


def test_a_missing_file_is_reported_not_swallowed(online, monkeypatch, tmp_path):
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", True)
    with pytest.raises(FileNotFoundError, match="missing from this server"):
        database.download_raw_file("x", "local-private://phonecdp/artwork/gone.pdf", str(tmp_path / "out.pdf"))


def _pdf_bytes(tmp_path) -> bytes:
    from reportlab.pdfgen import canvas
    path = tmp_path / "label.pdf"
    c = canvas.Canvas(str(path), pagesize=(100 * 2.8346, 80 * 2.8346))
    c.drawString(20, 20, "label")
    c.save()
    return path.read_bytes()


def test_brand_can_upload_artwork_with_no_cloudinary_and_read_it_back(world, monkeypatch, tmp_path):
    """The failure the brand saw: uploading a packaging PDF on a server with no Cloudinary account."""
    import tempfile
    from api import print_api

    def real_read_back(doc):    # the shared fixture stubs this out; use the same steps the server does
        tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False, dir=config.DATA_DIR)
        tmp.close()
        database.download_raw_file(doc["artwork_public_id"], doc["artwork_url"], tmp.name)
        return tmp.name

    monkeypatch.setattr(print_api, "_artwork_to_temp", real_read_back)
    monkeypatch.setattr(database, "_offline", False)
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", True)
    for name in ("CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"):
        monkeypatch.setattr(config, name, "")
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    pdf = _pdf_bytes(tmp_path)

    made = world.client.post("/api/brand/artwork", headers=admin, data={"name": "AI2"}, files={"file": ("AI2.pdf", pdf, "application/pdf")})
    assert made.status_code == 200, made.text
    body = made.json()
    assert body["artwork_url"].startswith("local-private://") and "artwork_public_id" not in body
    assert body["placement"]["size_mm"] == 7.5            # the pattern size the product is built around

    back = world.client.get(f"/api/brand/artwork/{body['id']}/file", headers=admin)
    assert back.status_code == 200 and back.content[:4] == b"%PDF"
    # Another brand can't read it.
    other = world.account("brand_admin", brand_id=world.brand("Other"))
    assert world.client.get(f"/api/brand/artwork/{body['id']}/file", headers=other).status_code == 404

    replaced = world.client.put(f"/api/brand/artwork/{body['id']}/file", headers=admin, files={"file": ("AI2b.pdf", pdf, "application/pdf")})
    assert replaced.status_code == 200, replaced.text


def test_without_the_switch_the_brand_sees_a_clear_message(world, monkeypatch, tmp_path):
    monkeypatch.setattr(database, "_offline", False)
    monkeypatch.setattr(config, "LOCAL_FILE_STORE", False)
    for name in ("CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"):
        monkeypatch.setattr(config, name, "")
    admin = world.account("brand_admin", brand_id=world.brand())
    made = world.client.post("/api/brand/artwork", headers=admin, data={"name": "AI2"}, files={"file": ("AI2.pdf", _pdf_bytes(tmp_path), "application/pdf")})
    assert made.status_code == 502 and "File storage isn't set up" in made.json()["detail"]


def test_private_files_are_not_reachable_over_http(world, tmp_path):
    private = os.path.join(config.DATA_DIR, "private_files", "phonecdp", "artwork")
    os.makedirs(private, exist_ok=True)
    with open(os.path.join(private, "secret.pdf"), "wb") as f:
        f.write(b"%PDF-1.4")
    try:
        for url in ("/local-cdn/phonecdp/artwork/secret.pdf", "/local-cdn/../private_files/phonecdp/artwork/secret.pdf",
                    "/private_files/phonecdp/artwork/secret.pdf"):
            assert world.client.get(url).status_code in (404, 401, 400), url
    finally:
        os.remove(os.path.join(private, "secret.pdf"))
