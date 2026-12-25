"""A print job from offer to reconciliation, and what each role may and may not do on the way."""
import pytest

import audit
import codes
import config


def _setup(world, quantity=50):
    brand = world.brand()
    vendor = world.vendor()
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand)
    brand_admin = world.account("brand_admin", brand_id=brand)
    vendor_admin = world.account("vendor_admin", vendor_id=vendor)
    job = world.job(brand_admin, cfg, quantity=quantity, vendor_id=vendor).json()
    return brand, vendor, press, cfg, brand_admin, vendor_admin, job


def _declare(client, headers, jid, first, last, outcome, reason=None):
    return client.post(f"/api/vendor/jobs/{jid}/declarations", headers=headers,
                       json={"from_serial": first, "to_serial": last, "outcome": outcome, "reason": reason})


def test_creating_a_job_allocates_unreadable_codes(world, db):
    _, vendor, _, _, brand_admin, _, job = _setup(world)
    assert job["status"] == "offered" and job["vendor_id"] == vendor and job["quantity"] == 50
    assert job["counts"]["assigned"] == 50 and job["counts"]["pending"] == 50
    rows = list(db.patterns.find({"print_job_id": job["id"]}))
    assert len(rows) == 50 and {r["status"] for r in rows} == {codes.ALLOCATED}
    for row in rows:
        assert "seed" not in row                      # the seed is not stored readable
        assert row["seed_enc"].startswith("e1.") and row["token_enc"].startswith("e1.")
        assert row["seed_hash"].startswith("v1:") and row["token_hash"].startswith("v1:")
        assert len(codes.token_of(row)) == 20 and codes.TOKEN_PATTERN.match(codes.token_of(row))
    assert len({r["token_hash"] for r in rows}) == 50 and len({r["seed_hash"] for r in rows}) == 50


def test_codes_can_be_found_again_from_what_a_scan_recovers(world, db):
    *_, job = _setup(world, quantity=5)
    row = db.patterns.find_one({"print_job_id": job["id"]})
    seed, token = codes.seed_of(row), codes.token_of(row)
    assert codes.find_by_seed(seed)["id"] == row["id"]
    assert codes.find_by_token(token)["id"] == row["id"]
    assert codes.find_by_token(token.lower())["id"] == row["id"]     # printed upper-case, scanned either way
    assert codes.find_by_token("A" * 20) is None and codes.find_by_token("short") is None and codes.find_by_token("") is None


def test_full_job_reconciles_with_two_unaccounted(world, db):
    brand, vendor, press, _, brand_admin, vendor_admin, job = _setup(world)
    c, jid = world.client, job["id"]
    assert c.post(f"/api/vendor/jobs/{jid}/accept", headers=vendor_admin, json={"press_id": press}).json()["status"] == "accepted"
    for index in (0, 1):                                              # download both print files
        response = c.get(f"/api/vendor/jobs/{jid}/files/{index}", headers=vendor_admin)
        assert response.status_code == 200, response.text
        assert response.content.startswith(b"%PDF")
    assert c.get(f"/api/vendor/jobs/{jid}", headers=vendor_admin).json()["status"] == "in_progress"
    assert codes.job_counts(jid)["pending"] == 50 and db.patterns.count_documents({"print_job_id": jid, "status": codes.RELEASED}) == 50

    n = lambda i: f"AC{i:04d}"
    assert _declare(c, vendor_admin, jid, n(1), n(40), "printed_ok").status_code == 200
    assert _declare(c, vendor_admin, jid, n(41), n(45), "rejected", "smudged ink").status_code == 200
    assert _declare(c, vendor_admin, jid, n(46), n(48), "voided", "torn web").status_code == 200
    counts = c.get(f"/api/vendor/jobs/{jid}/counts", headers=vendor_admin).json()["counts"]
    assert (counts["printed_ok"], counts["rejected"], counts["voided"], counts["pending"]) == (40, 5, 3, 2)

    closed = c.post(f"/api/vendor/jobs/{jid}/close", headers=vendor_admin, json={"files_deleted": True, "plates_destroyed": True})
    assert closed.status_code == 200, closed.text
    final = closed.json()["counts"]
    assert final == {"assigned": 50, "pending": 0, "printed_ok": 40, "rejected": 5, "voided": 3, "unused_returned": 0,
                     "unaccounted": 2, "in_market": 0}
    assert sum(final[k] for k in ("printed_ok", "rejected", "voided", "unused_returned", "unaccounted")) == 50

    # The two never-declared codes are switched off, the printed ones are not.
    dead = list(db.patterns.find({"print_job_id": jid, "status": codes.UNACCOUNTED}))
    assert sorted(r["serial_number"] for r in dead) == [n(49), n(50)]
    assert db.patterns.count_documents({"print_job_id": jid, "status": codes.PRINTED_OK}) == 40

    # The brand sees the same books and is told something needs attention.
    seen = world.client.get(f"/api/brand/print-jobs/{jid}", headers=brand_admin).json()
    assert seen["status"] == "closed" and seen["counts"]["unaccounted"] == 2 and seen["needs_attention"] is True
    assert len(seen["declarations"]) == 3

    # Nothing more can change once closed.
    assert _declare(c, vendor_admin, jid, n(49), n(49), "printed_ok").status_code == 409
    assert c.get(f"/api/vendor/jobs/{jid}/files/0", headers=vendor_admin).status_code == 409
    assert c.post(f"/api/vendor/jobs/{jid}/close", headers=vendor_admin, json={"files_deleted": True, "plates_destroyed": True}).status_code == 409

    # Every step is in the audit trail, and the trail is intact.
    actions = [e["action"] for e in reversed(audit.recent(100))]
    for expected in ("printjob.create", "printjob.accept", "printjob.download", "printjob.declare", "printjob.close"):
        assert expected in actions
    assert audit.verify_chain()["ok"]


def test_accept_needs_an_approved_press(world):
    _, vendor, press, _, _, vendor_admin, job = _setup(world)
    pending = world.press(vendor, status="pending")
    other = world.press(world.vendor("Other"))
    for bad in (None, pending, other, 9999):
        r = world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": bad})
        assert r.status_code == 422, bad


def test_files_are_locked_until_the_job_is_accepted(world):
    *_, vendor_admin, job = _setup(world)
    assert world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin).status_code == 409


def test_declarations_are_checked(world, db):
    _, _, press, _, _, vendor_admin, job = _setup(world)
    c, jid = world.client, job["id"]
    c.post(f"/api/vendor/jobs/{jid}/accept", headers=vendor_admin, json={"press_id": press})
    n = lambda i: f"AC{i:04d}"
    # Nothing downloaded yet, so nothing can be declared printed.
    assert _declare(c, vendor_admin, jid, n(1), n(5), "printed_ok").status_code == 409
    c.get(f"/api/vendor/jobs/{jid}/files/0", headers=vendor_admin)    # releases AC0001..AC0025
    assert _declare(c, vendor_admin, jid, n(1), n(10), "printed_ok").status_code == 200
    assert _declare(c, vendor_admin, jid, n(5), n(12), "printed_ok").status_code == 409          # overlaps
    assert _declare(c, vendor_admin, jid, n(30), n(35), "printed_ok").status_code == 409         # file 1 never downloaded
    assert _declare(c, vendor_admin, jid, n(11), n(12), "rejected").status_code == 422           # needs a reason
    assert _declare(c, vendor_admin, jid, n(12), n(11), "rejected", "bad").status_code == 422    # runs backwards
    assert _declare(c, vendor_admin, jid, n(1), n(99), "rejected", "bad").status_code == 422     # outside the job
    assert _declare(c, vendor_admin, jid, "ZZ0001", "ZZ0002", "rejected", "bad").status_code == 422
    assert codes.job_counts(jid)["printed_ok"] == 10                                              # nothing leaked through


def test_close_needs_the_attestation(world):
    _, _, press, _, _, vendor_admin, job = _setup(world)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    for body in ({"files_deleted": True, "plates_destroyed": False}, {"files_deleted": False, "plates_destroyed": True}):
        assert world.client.post(f"/api/vendor/jobs/{job['id']}/close", headers=vendor_admin, json=body).status_code == 422


def test_closing_never_balances_wrongly(world, db):
    from api import print_api
    import pytest
    _, _, press, _, _, vendor_admin, job = _setup(world, quantity=5)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    db.patterns.delete_one({"print_job_id": job["id"]})              # a record vanishes: the books can't balance
    with pytest.raises(RuntimeError):
        print_api.close_job_now(job["id"], "test")
    assert db.print_jobs.find_one({"id": job["id"]})["status"] != "closed"


def test_close_is_repeatable(world):
    from api import print_api
    _, _, press, _, _, vendor_admin, job = _setup(world, quantity=5)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    assert print_api.close_job_now(job["id"], "w")["already_closed"] is False
    assert print_api.close_job_now(job["id"], "w")["already_closed"] is True


def test_unaccounted_and_rejected_codes_do_not_verify(world, db):
    """The scan path: a switched-off code must read as 'could not verify' even if its pattern looks genuine."""
    import app as app_module
    from unittest import mock
    _, _, press, _, _, vendor_admin, job = _setup(world, quantity=5)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    _declare(world.client, vendor_admin, job["id"], "AC0001", "AC0001", "printed_ok")
    _declare(world.client, vendor_admin, job["id"], "AC0002", "AC0002", "rejected", "ink")
    rows = {r["serial_number"]: r for r in db.patterns.find({"print_job_id": job["id"]})}

    def scan(serial):
        fake = {"verdict": "AUTHENTIC", "confidence": 0.9, "scores": {"moire": .9, "color": .9, "correlation": .9, "gradient": .9},
                "weights": {}, "seed_recovered": codes.seed_of(rows[serial]), "aligned_filename": "a.png", "roi_filename": "r.png",
                "dm_diagnostic": {}}
        with mock.patch.object(app_module, "verify_pattern", return_value=fake), \
                mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
            return world.client.post("/api/verify", files={"captured": ("c.jpg", b"jpeg", "image/jpeg")})

    good, bad, undeclared = scan("AC0001"), scan("AC0002"), scan("AC0003")
    assert good.status_code == 200 and good.json()["verdict"] == "AUTHENTIC" and good.json()["state"] == "registered"
    assert db.patterns.find_one({"serial_number": "AC0001"})["status"] == codes.IN_MARKET        # first scan moved it on
    assert codes.job_counts(job["id"])["printed_ok"] == 1                                         # ...and the books still say printed
    assert bad.status_code == 200 and bad.json()["verdict"] == "SUSPICIOUS" and bad.json()["state"] == "withdrawn"
    assert bad.json()["offer"] is None
    # Downloaded but never declared printed: a good-looking pattern is still not enough.
    assert undeclared.json()["verdict"] == "SUSPICIOUS" and undeclared.json()["state"] == "not_active"
    assert undeclared.json()["offer"] is None
    assert db.verifications.find_one({"pattern_id": rows["AC0003"]["id"]})["decided_by"] == "code status RELEASED"
    # The public answer carries facts only.
    for answer in (good.json(), bad.json(), undeclared.json()):
        for leaked in ("scores", "weights", "seed_recovered", "decided_by", "confidence", "engine_verdict", "dm_diagnostic"):
            assert leaked not in answer


def test_calibration_verify_uses_the_same_code_status_rule(world, db, monkeypatch):
    """The demo scan path words its answer from the code's status too: an undeclared code is not active."""
    from unittest import mock
    from api import calibration_api
    _, _, press, _, _, vendor_admin, job = _setup(world, quantity=3)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    _declare(world.client, vendor_admin, job["id"], "AC0001", "AC0001", "printed_ok")
    rows = {r["serial_number"]: r for r in db.patterns.find({"print_job_id": job["id"]})}
    monkeypatch.setattr(config, "CALIBRATION_PASSCODE", "pw")

    def scan(serial):
        fake = {"verdict": "AUTHENTIC", "confidence": 0.9, "scores": {"moire": .9, "color": .9, "correlation": .9, "gradient": .9},
                "seed_recovered": codes.seed_of(rows[serial])}
        with mock.patch.object(calibration_api, "verify_pattern", return_value=fake):
            return world.client.post("/api/calibration/verify", headers={"x-calibration-passcode": "pw"},
                                     files={"captured": ("c.jpg", b"jpeg", "image/jpeg")})

    good, undeclared = scan("AC0001"), scan("AC0003")
    assert good.status_code == 200 and good.json()["state"] == "registered"
    assert undeclared.status_code == 200 and undeclared.json()["state"] == "not_active"
    assert undeclared.json()["offer"] is None


def _own_print_job(world, quantity=5):
    """A job the brand prints itself (no vendor), with its first file downloaded."""
    brand = world.brand()
    admin = world.account("brand_admin", brand_id=brand)
    job = world.job(admin, world.artwork(brand), quantity=quantity).json()
    assert job["status"] == "draft" and job["vendor_id"] is None
    assert world.client.get(f"/api/brand/print-jobs/{job['id']}/files/0", headers=admin).status_code == 200
    return admin, job


def _brand_declare(world, admin, jid, first, last, outcome="printed_ok", reason=None):
    return world.client.post(f"/api/brand/print-jobs/{jid}/declarations", headers=admin,
                             json={"from_serial": first, "to_serial": last, "outcome": outcome, "reason": reason})


def test_a_brand_can_declare_its_own_labels_printed(world, db):
    admin, job = _own_print_job(world)
    assert {r["status"] for r in db.patterns.find({"print_job_id": job["id"]})} <= {codes.RELEASED, codes.ALLOCATED}
    answer = _brand_declare(world, admin, job["id"], "AC0001", "AC0003")
    assert answer.status_code == 200, answer.text
    assert answer.json()["counts"]["printed_ok"] == 3
    assert db.patterns.find_one({"serial_number": "AC0002"})["status"] == codes.PRINTED_OK
    assert db.audit_events.count_documents({"action": "printjob.declare"}) == 1


def test_a_brand_label_cannot_be_declared_twice_or_before_its_file_is_downloaded(world, db):
    admin, job = _own_print_job(world, quantity=30)               # per_file is 25: the second file is not downloaded
    assert _brand_declare(world, admin, job["id"], "AC0001", "AC0002").status_code == 200
    assert _brand_declare(world, admin, job["id"], "AC0002", "AC0002").status_code == 409
    early = _brand_declare(world, admin, job["id"], "AC0026", "AC0027")
    assert early.status_code == 409 and "Download the print file" in early.json()["detail"]


def test_a_brand_cannot_declare_a_job_it_gave_to_a_vendor(world, db):
    brand, vendor = world.brand(), world.vendor()
    world.engage(brand, vendor)
    admin = world.account("brand_admin", brand_id=brand)
    job = world.job(admin, world.artwork(brand), quantity=5, vendor_id=vendor).json()
    answer = _brand_declare(world, admin, job["id"], "AC0001", "AC0001")
    assert answer.status_code == 409 and "vendor declares" in answer.json()["detail"]


def test_only_a_brand_admin_declares_and_only_on_its_own_jobs(world, db):
    admin, job = _own_print_job(world)
    member = world.account("brand_member", brand_id=db.print_jobs.find_one({"id": job["id"]})["brand_id"], permissions=["labels"])
    assert _brand_declare(world, member, job["id"], "AC0001", "AC0001").status_code == 403
    other = world.account("brand_admin", brand_id=world.brand("Other"))
    assert _brand_declare(world, other, job["id"], "AC0001", "AC0001").status_code == 404


def test_a_declared_brand_label_then_passes_a_scan(world, db):
    import app as app_module
    from unittest import mock
    admin, job = _own_print_job(world)
    row = db.patterns.find_one({"serial_number": "AC0001"})
    fake = {"verdict": "AUTHENTIC", "confidence": 0.9, "scores": {"moire": .9, "color": .9, "correlation": .9, "gradient": .9},
            "weights": {}, "seed_recovered": codes.seed_of(row), "aligned_filename": "a.png", "roi_filename": "r.png", "dm_diagnostic": {}}

    def scan():
        with mock.patch.object(app_module, "verify_pattern", return_value=fake), \
                mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
            return world.client.post("/api/verify", files={"captured": ("c.jpg", b"jpeg", "image/jpeg")}).json()

    assert scan()["state"] == "not_active"
    _brand_declare(world, admin, job["id"], "AC0001", "AC0001")
    answer = scan()
    assert answer["state"] == "registered" and answer["scan_count"] == 2


def test_a_retake_request_is_not_recorded_as_a_scan(world, db):
    import app as app_module
    from unittest import mock
    _, _, press, _, _, vendor_admin, job = _setup(world, quantity=5)
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})
    world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    _declare(world.client, vendor_admin, job["id"], "AC0001", "AC0001", "printed_ok")
    row = db.patterns.find_one({"serial_number": "AC0001"})
    fake = {"verdict": "AUTHENTIC", "confidence": 0.9, "scores": {"moire": .9, "color": .9, "correlation": .9, "gradient": .9},
            "weights": {}, "seed_recovered": codes.seed_of(row), "aligned_filename": "a.png", "roi_filename": "r.png",
            "dm_diagnostic": {}, "retake_requested": True, "retake_reasons": ["is_low_light"]}
    with mock.patch.object(app_module, "verify_pattern", return_value=fake), \
            mock.patch.object(app_module, "upload_to_cloudinary", return_value={"secure_url": "/x", "public_id": "x"}):
        answer = world.client.post("/api/verify", files={"captured": ("c.jpg", b"jpeg", "image/jpeg")})
    assert answer.status_code == 200
    assert answer.json() == {"retake_requested": True, "retake_reasons": ["is_low_light"], "reason": "photo_dark"}
    assert db.verifications.count_documents({}) == 0
    # The photo itself is kept as numbers, so retakes can be counted.
    kept = db.scan_attempts.find_one({})
    assert kept["outcome"] == "retake" and kept["reason"] == "photo_dark" and "location" not in kept
    assert db.patterns.find_one({"serial_number": "AC0001"})["status"] == codes.PRINTED_OK


def test_qr_needs_the_verification_address(world, monkeypatch):
    brand = world.brand()
    cfg = world.artwork(brand, qr={"x_mm": 40.0, "y_mm": 5.0, "size_mm": 14.0})
    admin = world.account("brand_admin", brand_id=brand)
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "")
    assert world.job(admin, cfg, quantity=5).status_code == 422
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    assert world.job(admin, cfg, quantity=5).status_code == 200


def test_qr_is_drawn_into_the_print_file(world, monkeypatch):
    from pypdf import PdfReader
    import io
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    brand, vendor = world.brand(), world.vendor()
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand, qr={"x_mm": 40.0, "y_mm": 5.0, "size_mm": 14.0})
    admin, vendor_admin = world.account("brand_admin", brand_id=brand), world.account("vendor_admin", vendor_id=vendor)
    job = world.job(admin, cfg, quantity=5, vendor_id=vendor).json()
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})

    import artwork
    drawn = []
    real_draw = artwork.draw_qr
    monkeypatch.setattr(artwork, "draw_qr", lambda c, token, *rest, **kw: (drawn.append(token), real_draw(c, token, *rest, **kw))[1])
    with_qr = world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    assert with_qr.status_code == 200, with_qr.text
    # Each label's QR carries that label's own token, and its text is the upper-case verify link.
    tokens = {codes.token_of(r) for r in world.db.patterns.find({"print_job_id": job["id"]})}
    assert set(drawn) == tokens and len(drawn) == 5
    assert artwork.qr_text(drawn[0]) == f"HTTPS://VERIFY.EXAMPLE.TEST/Q/{drawn[0]}"
    monkeypatch.setattr(artwork, "draw_qr", real_draw)
    pages = PdfReader(io.BytesIO(with_qr.content)).pages
    assert len(pages) == 5
    qr_ops = len(pages[0].get_contents().get_data())

    plain_cfg = world.artwork(brand)
    job2 = world.job(admin, plain_cfg, quantity=5, vendor_id=vendor, serial_start=100).json()
    world.client.post(f"/api/vendor/jobs/{job2['id']}/accept", headers=vendor_admin, json={"press_id": press})
    without = world.client.get(f"/api/vendor/jobs/{job2['id']}/files/0", headers=vendor_admin)
    assert qr_ops > len(PdfReader(io.BytesIO(without.content)).pages[0].get_contents().get_data()) + 500
    # The job and serial range are written into the file itself.
    assert f"truescan-job-{job['id']}" in (PdfReader(io.BytesIO(with_qr.content)).metadata.get("/Keywords") or "")


def test_qr_placement_is_validated():
    import artwork
    page = [{"width_mm": 100.0, "height_mm": 80.0}]
    base = {"page": 0, "x_mm": 5.0, "y_mm": 5.0, "size_mm": 7.5, "rotation": 0, "white_backing": True}
    ok = {**base, "qr": {"x_mm": 40.0, "y_mm": 5.0, "size_mm": 14.0}}
    assert artwork.validate_placement(ok, page) is None
    assert "at least 12" in artwork.validate_placement({**base, "qr": {"x_mm": 40.0, "y_mm": 5.0, "size_mm": 8.0}}, page)
    assert "off the page" in artwork.validate_placement({**base, "qr": {"x_mm": 95.0, "y_mm": 5.0, "size_mm": 14.0}}, page)
    assert "on top of the SecureCode" in artwork.validate_placement({**base, "qr": {"x_mm": 6.0, "y_mm": 6.0, "size_mm": 14.0}}, page)


# ── One mark: a QR joined to the SecureCode ──────────────────────────────────

def test_a_joined_qr_sits_against_the_code_and_is_centred_on_it():
    import artwork
    base = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "rotation": 0, "white_backing": True}
    small = {**base, "size_mm": 7.5}
    foot = artwork.footprint_mm(7.5)                                   # 11.34 mm block + 1 mm white each side
    got = {side: artwork.joined_qr({**small, "qr": {"joined": side}}) for side in artwork.JOIN_SIDES}
    assert all(q["size_mm"] == 12.0 for q in got.values())              # never below the smallest QR that scans
    off = round((foot - 12.0) / 2, 3)
    assert got["left"] == {"x_mm": 18.0, "y_mm": 30.0 + off, "size_mm": 12.0}
    assert got["right"] == {"x_mm": round(30.0 + foot, 3), "y_mm": 30.0 + off, "size_mm": 12.0}
    assert got["above"] == {"x_mm": 30.0 + off, "y_mm": 18.0, "size_mm": 12.0}
    assert got["below"] == {"x_mm": 30.0 + off, "y_mm": round(30.0 + foot, 3), "size_mm": 12.0}
    # Beside the 15 mm pattern the QR stops at 16 mm; it does not grow to the 22.7 mm block.
    big = artwork.joined_qr({**base, "size_mm": 15.0, "qr": {"joined": "left"}})
    assert big["size_mm"] == 16.0 and big["x_mm"] == 14.0
    # Without the white backing the code brings no margin, so the QR keeps 1 mm clear of it.
    bare = artwork.joined_qr({**small, "white_backing": False, "qr": {"joined": "left"}})
    assert bare["x_mm"] == 30.0 - artwork.QUIET_MM - 12.0
    # The numbers stored with a joined QR are never what is printed.
    stale = {**small, "qr": {"joined": "left", "x_mm": 70.0, "y_mm": 60.0, "size_mm": 30.0}}
    assert artwork.resolved_qr(stale) == {"joined": "left", **got["left"]}
    free = {"x_mm": 60.0, "y_mm": 5.0, "size_mm": 14.0}
    assert artwork.resolved_qr({**small, "qr": free}) == free and artwork.resolved_qr(small) is None


def test_a_joined_qr_is_validated_where_it_lands():
    import artwork
    page = [{"width_mm": 100.0, "height_mm": 80.0}]
    base = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True}
    for side in artwork.JOIN_SIDES:
        assert artwork.validate_placement({**base, "qr": {"joined": side}}, page) is None, side
    # No room on that side of the code.
    assert "run off the page" in artwork.validate_placement({**base, "x_mm": 5.0, "qr": {"joined": "left"}}, page)
    assert "run off the page" in artwork.validate_placement({**base, "y_mm": 60.0, "qr": {"joined": "below"}}, page)
    band = {"x_mm": 10.0, "y_mm": 30.0, "width_mm": 15.0, "height_mm": 12.0}
    assert "seal band" in artwork.validate_placement({**base, "seam": band, "qr": {"joined": "left"}}, page)
    assert "left, right, above or below" in artwork.validate_placement({**base, "qr": {"joined": "inside"}}, page)


def test_saving_a_joined_qr_stores_where_the_server_put_it(world, monkeypatch):
    import artwork
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    placement = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True,
                 "qr": {"joined": "left", "x_mm": 70.0, "y_mm": 60.0, "size_mm": 30.0}}
    saved = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin, json={"placement": placement})
    assert saved.status_code == 200, saved.text
    want = artwork.joined_qr(placement)
    assert saved.json()["placement"]["qr"] == {"joined": "left", "link": "label", **want}
    # A joined QR needs nothing but its side.
    only_side = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin,
                                   json={"placement": {**placement, "qr": {"joined": "right"}}})
    assert only_side.json()["placement"]["qr"]["x_mm"] == artwork.joined_qr({**placement, "qr": {"joined": "right"}})["x_mm"]
    no_room = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin,
                                 json={"placement": {**placement, "x_mm": 5.0, "qr": {"joined": "left"}}})
    assert no_room.status_code == 422 and "run off the page" in no_room.text


@pytest.mark.parametrize("sheet", [False, True])
def test_a_joined_qr_is_printed_where_joined_qr_says(world, monkeypatch, sheet):
    import artwork
    from reportlab.lib.units import mm
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    brand, vendor = world.brand(), world.vendor()
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand)
    # Stored numbers that are wrong on purpose: the print must not use them.
    placement = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True, "seam": None,
                 "qr": {"joined": "left", "x_mm": 70.0, "y_mm": 60.0, "size_mm": 30.0}}
    changes = {"placement": placement}
    if sheet:
        changes["sheet"] = {**artwork.sheet_defaults(), "enabled": True}
    world.db.artwork_configs.update_one({"id": cfg}, {"$set": changes})
    admin, vendor_admin = world.account("brand_admin", brand_id=brand), world.account("vendor_admin", vendor_id=vendor)
    job = world.job(admin, cfg, quantity=2, vendor_id=vendor).json()
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})

    drawn = []
    real_draw = artwork.draw_qr
    monkeypatch.setattr(artwork, "draw_qr", lambda c, token, left, bottom, size, base=None:
                        (drawn.append((left / mm, bottom / mm, size)), real_draw(c, token, left, bottom, size, base))[1])
    got = world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    assert got.status_code == 200, got.text
    want = artwork.joined_qr(placement)
    assert len(drawn) == 2 and all(size == want["size_mm"] for _, _, size in drawn)
    if sheet:
        layout = artwork.sheet_layout(changes["sheet"], {"width_mm": 100.0, "height_mm": 80.0}, placement)
        slots = artwork._slot_origins(layout)[:2]
        expect = [(left + want["x_mm"], layout["paper_height_mm"] - top - want["y_mm"] - want["size_mm"]) for left, top in slots]
    else:
        expect = [(want["x_mm"], 80.0 - want["y_mm"] - want["size_mm"])] * 2
    for (left, bottom, _), (want_left, want_bottom) in zip(drawn, expect):
        assert abs(left - want_left) < 0.01 and abs(bottom - want_bottom) < 0.01

def test_a_common_qr_opens_the_scanner_and_is_the_same_on_every_label(world, monkeypatch):
    import artwork
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "https://verify.example.test")
    assert artwork.common_link() == "https://verify.example.test/shop/scan"      # lower case: paths are case-sensitive
    brand, vendor = world.brand(), world.vendor()
    world.engage(brand, vendor)
    press = world.press(vendor)
    cfg = world.artwork(brand)
    admin, vendor_admin = world.account("brand_admin", brand_id=brand), world.account("vendor_admin", vendor_id=vendor)
    placement = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True,
                 "qr": {"joined": "left", "link": "common"}}
    saved = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin, json={"placement": placement})
    assert saved.status_code == 200, saved.text
    assert saved.json()["placement"]["qr"]["link"] == "common"
    job = world.job(admin, cfg, quantity=3, vendor_id=vendor).json()
    world.client.post(f"/api/vendor/jobs/{job['id']}/accept", headers=vendor_admin, json={"press_id": press})

    texts, tokens = [], []
    real_text, real_qr = artwork.draw_qr_text, artwork.draw_qr
    monkeypatch.setattr(artwork, "draw_qr_text", lambda c, text, *rest: (texts.append(text), real_text(c, text, *rest))[1])
    monkeypatch.setattr(artwork, "draw_qr", lambda c, token, *rest, **kw: (tokens.append(token), real_qr(c, token, *rest, **kw))[1])
    got = world.client.get(f"/api/vendor/jobs/{job['id']}/files/0", headers=vendor_admin)
    assert got.status_code == 200, got.text
    assert texts == ["https://verify.example.test/shop/scan"] * 3 and tokens == []   # no label's token in it
    # A link that is neither is refused.
    bad = world.client.patch(f"/api/brand/artwork/{cfg}", headers=admin,
                             json={"placement": {**placement, "qr": {"joined": "left", "link": "elsewhere"}}})
    assert bad.status_code == 422
    assert "page or the scanner" in artwork.validate_placement(
        {**placement, "qr": {"joined": "left", "link": "elsewhere"}}, [{"width_mm": 100.0, "height_mm": 80.0}])