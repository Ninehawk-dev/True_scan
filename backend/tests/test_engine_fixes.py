"""Phase 0 bug fixes: the published photocopy model, code aliasing, and batch verify."""
import io

import cdp_engine
import published_model


# ── aliasing: eight strings used to decode to the same seed ───────────────

def _split_for_ciphertext(ct: int):
    payload = cdp_engine._b32_encode(ct, 7)
    full = payload + cdp_engine._check_char(payload)
    return full[:4], full[4:]


def test_split_and_recombine_round_trip():
    for seed in (0, 1, 12345, 0x7FFFFFFF, 0xDEADBEEF & 0x7FFFFFFF):
        a, b = cdp_engine.split_seed_for_dm(seed)
        assert cdp_engine.recombine_seed_from_dm(a, b) == seed


def test_a_payload_above_32_bits_is_rejected():
    seed = 424242
    ct = cdp_engine.feistel_encrypt(seed)
    assert cdp_engine.recombine_seed_from_dm(*_split_for_ciphertext(ct)) == seed
    # The same low 32 bits with a higher bit set: 7 Base32 characters hold 35 bits.
    for extra in (1 << 32, 2 << 32, 7 << 32):
        assert cdp_engine.recombine_seed_from_dm(*_split_for_ciphertext(ct + extra)) is None


def test_bad_inputs_still_return_none():
    assert cdp_engine.recombine_seed_from_dm("", "ABCD") is None
    assert cdp_engine.recombine_seed_from_dm("ABC", "DEFG") is None
    assert cdp_engine.recombine_seed_from_dm("!!!!", "????") is None


# ── the published model gets the texture it needs ─────────────────────────

class _Spy:
    def __init__(self):
        self.args = None

    def __call__(self, model, scores, confidence, texture=None):
        self.args = (model, scores, confidence, texture)
        return {"verdict": "AUTHENTIC", "score": 0.9, "using": "image detail"}


def test_image_model_receives_texture(monkeypatch):
    spy = _Spy()
    measured = {"high_freq": 0.1, "mid_freq": 0.2, "local_contrast": 3.0, "roi_px": 400}
    monkeypatch.setattr(published_model, "published", lambda: {"kind": "image", "version": 4, "ready": True})
    monkeypatch.setattr(published_model, "texture_of", lambda result: measured)
    monkeypatch.setattr(published_model.calibration, "apply", spy)
    judged = published_model.judge({"scores": {"moire": 0.7}, "confidence": 0.7})
    assert spy.args[3] == measured
    assert judged["verdict"] == "AUTHENTIC" and judged["version"] == 4


def test_other_models_do_not_pay_for_texture(monkeypatch):
    spy = _Spy()

    def explode(result):
        raise AssertionError("texture should not be measured for a threshold model")

    monkeypatch.setattr(published_model, "published", lambda: {"kind": "threshold", "version": 2, "ready": True})
    monkeypatch.setattr(published_model, "texture_of", explode)
    monkeypatch.setattr(published_model.calibration, "apply", spy)
    published_model.judge({"scores": {}, "confidence": 0.5})
    assert spy.args[3] is None


def test_no_published_model_leaves_the_engine_in_charge(db):
    assert published_model.judge({"scores": {}, "confidence": 0.5})["verdict"] is None


def test_texture_of_returns_none_without_a_crop():
    import texture
    assert texture.texture_of({}) is None
    assert texture.texture_of({"roi_filename": "does-not-exist.png"}) is None


# ── batch verify ──────────────────────────────────────────────────────────

def _signed_in(client, db):
    import auth
    db.accounts.insert_one({"id": 1, "username": "root", "role": "godmode"})
    return {}


def _fake_result(seed):
    return {"verdict": "AUTHENTIC", "confidence": 0.8, "scores": {"moire": 0.8, "color": 0.7, "correlation": 0.7, "gradient": 0.7},
            "seed_recovered": seed, "aligned_filename": "x_aligned.png", "roi_filename": "x_roi.png", "align_method": "dm"}


def test_batch_verify_scores_each_capture_and_checks_the_label(client, db, monkeypatch, tmp_path):
    import app as app_module
    import config
    db.patterns.insert_one({"id": 1, "seed": 777, "brand_id": 1, "serial_number": "S1", "label": "L", "block_size": 16})
    outcomes = iter([_fake_result(777), _fake_result(999), {"verdict": "UNABLE_TO_VERIFY", "error": "no code found"}])
    monkeypatch.setattr(app_module, "verify_pattern", lambda path, uploads_dir=None: next(outcomes))
    monkeypatch.setattr(app_module, "upload_to_cloudinary", lambda path, folder, public_id=None: {"secure_url": "/x", "public_id": "x"})
    # Skip the sign-in wall: this test is about the verification logic, which has its own tests.
    monkeypatch.setattr("auth.current_account", lambda request: {"id": 1, "role": "godmode", "username": "root"})
    files = [("captured_files", (f"c{i}.jpg", io.BytesIO(b"not really an image"), "image/jpeg")) for i in range(3)]
    response = client.post("/api/verify/batch", data={"pattern_id": "1"}, files=files)
    assert response.status_code == 200, response.text
    results = response.json()["results"]
    assert [r["verdict"] for r in results] == ["AUTHENTIC", "ERROR", "ERROR"]
    assert "different label" in results[1]["error"]
    assert results[2]["error"] == "no code found"
    assert db.verifications.count_documents({}) == 1
    assert db.verifications.find_one({})["seed_recovered"] == 777
