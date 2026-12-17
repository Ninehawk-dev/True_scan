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


# ── reading the two codes in the right order ──────────────────────────────

AMBIGUOUS_SEED = 1727052551          # its codes D4JH + BVCZ also read as seed 1581375245 when swapped


def test_a_swap_ambiguous_label_is_read_as_the_registered_seed(monkeypatch):
    assert cdp_engine.split_seed_for_dm(AMBIGUOUS_SEED) == ("D4JH", "BVCZ")
    assert cdp_engine.recombine_seed_from_dm("BVCZ", "D4JH") == 1581375245       # the trap: swapped is also valid
    assert cdp_engine.is_swap_ambiguous(AMBIGUOUS_SEED)
    for registered, other in ((AMBIGUOUS_SEED, 1581375245), (1581375245, AMBIGUOUS_SEED)):
        monkeypatch.setattr(cdp_engine, "PATTERN_LOOKUP", lambda seed, registered=registered: {"id": 1} if seed == registered else None)
        # Whichever order the codes are found in, the registered label wins.
        for first, second in (("D4JH", "BVCZ"), ("BVCZ", "D4JH")):
            share_a, share_b, seed = cdp_engine.resolve_seed_pair(first, second)
            assert seed == registered and cdp_engine.recombine_seed_from_dm(share_a, share_b) == registered
        assert other != registered


def test_an_ambiguous_pair_with_no_or_two_registered_labels_is_not_guessed(monkeypatch):
    monkeypatch.setattr(cdp_engine, "PATTERN_LOOKUP", lambda seed: None)
    assert cdp_engine.resolve_seed_pair("D4JH", "BVCZ") is None
    monkeypatch.setattr(cdp_engine, "PATTERN_LOOKUP", lambda seed: {"id": 1})
    assert cdp_engine.resolve_seed_pair("D4JH", "BVCZ") is None


def test_a_swapped_pair_that_reads_above_the_seed_range_is_not_a_label(monkeypatch):
    monkeypatch.setattr(cdp_engine, "PATTERN_LOOKUP", lambda seed: None)
    big = 2 ** 31 + 12345                               # a valid 32-bit read, but no label of ours has it
    a, b = cdp_engine.split_seed_for_dm(big)
    assert cdp_engine.recombine_seed_from_dm(a, b) == big
    assert cdp_engine.resolve_seed_pair(a, b) is None


def test_every_issued_seed_reads_back_in_either_order(monkeypatch):
    """100,000 random seeds: shown in swapped order they still resolve to themselves. (A 300,000-seed
    run found 1,205 swap-ambiguous seeds and no wrong answer.)"""
    import random
    rng = random.Random(11)
    for _ in range(100_000):
        seed = rng.randrange(2 ** 31)
        a, b = cdp_engine.split_seed_for_dm(seed)
        monkeypatch.setattr(cdp_engine, "PATTERN_LOOKUP", lambda s, seed=seed: {"id": 1} if s == seed else None)
        result = cdp_engine.resolve_seed_pair(b, a)
        assert result is not None and result[2] == seed and result[0] == a


def test_new_codes_never_use_a_swap_ambiguous_seed(db):
    import codes
    seeds = codes._unused_seeds(3000)
    assert len(seeds) == 3000 and not any(cdp_engine.is_swap_ambiguous(s) for s in seeds)


def test_the_engine_has_a_version():
    import codes
    assert codes.engine_version() == cdp_engine.ENGINE_VERSION != "unversioned"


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

def _fake_result(seed):
    return {"verdict": "AUTHENTIC", "confidence": 0.8, "scores": {"moire": 0.8, "color": 0.7, "correlation": 0.7, "gradient": 0.7},
            "seed_recovered": seed, "aligned_filename": "x_aligned.png", "roi_filename": "x_roi.png", "align_method": "dm"}


def test_batch_verify_scores_each_capture_and_checks_the_label(client, db, monkeypatch, tmp_path):
    import app as app_module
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
    row = db.verifications.find_one({})
    assert "seed_recovered" not in row
    import crypto
    assert row["seed_hash"] == crypto.blind_index("seed", "777")
