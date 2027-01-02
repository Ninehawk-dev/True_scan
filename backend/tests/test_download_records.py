"""Whoever takes a working code out of the system is on record, and a preview holds no working code."""
import pytest

import audit
import codes
from api import print_api
from tests.conftest import PRODUCT


def _run(world, db, quantity=3, label_format="NH-C1"):
    brand = world.brand("Acme")
    staff = world.account("godmode")
    job = world.job(staff, world.artwork(brand), brand_id=brand, quantity=quantity, label_format=label_format)
    assert job.status_code == 200, job.text
    return brand, staff, job.json()


def _events(action):
    return [e for e in audit.recent(50) if e["action"] == action]


def _labels(db, job):
    return sorted(db.patterns.find({"print_job_id": job["id"]}), key=lambda p: p["id"])


def test_a_label_file_taken_by_a_brand_member_is_on_record(world, db):
    brand, _, job = _run(world, db)
    member = world.account("brand_member", brand_id=brand, username="kim", permissions=["labels"])
    label = _labels(db, job)[0]
    for kind in ("pattern-matrix-pdf", "pattern-matrix-png", "pattern-png"):
        assert world.client.get(f"/api/brand/labels/{label['id']}/files/{kind}", headers=member).status_code == 200
    events = _events("label.download")
    assert sorted(e["after"]["file"] for e in events) == ["pattern-matrix-pdf", "pattern-matrix-png", "pattern-png"]   # once each
    assert {e["actor"]["username"] for e in events} == {"kim"}
    assert {e["target"] for e in events} == {f"brand:{brand}/pattern:{label['id']}"}
    # A file that wasn't given out leaves no record.
    assert world.client.get(f"/api/brand/labels/{label['id']}/files/nothing", headers=member).status_code == 404
    assert world.client.get(f"/api/brand/labels/{label['id']}/files/label-pdf", headers=member).status_code == 409
    assert len(_events("label.download")) == 3


@pytest.mark.parametrize("route, kind", [("download", "pattern-png"), ("pdf?size_mm=7.5", "pattern-pdf"),
                                         ("auth-block-png", "pattern-matrix-png"), ("auth-block-pdf?size_mm=7.5", "pattern-matrix-pdf")])
def test_a_label_file_taken_from_the_lab_is_on_record(world, db, route, kind):
    brand, staff, job = _run(world, db)
    label = _labels(db, job)[0]
    assert world.client.get(f"/api/patterns/{label['id']}/{route}", headers=staff).status_code == 200
    (event,) = _events("label.download")
    assert event["after"] == {"file": kind} and event["actor"]["role"] == "godmode"
    assert event["target"] == f"brand:{brand}/pattern:{label['id']}"


def test_making_and_deleting_a_single_label_is_on_record(world, db):
    brand = world.brand("Acme")
    staff = world.account("godmode")
    boss = world.account("brand_admin", brand_id=brand, username="boss")
    made = world.client.post("/api/brand/labels", headers=boss, json={"serial_number": "ONE-1", "product": PRODUCT})
    assert made.status_code == 200, made.text
    lab = world.client.post("/api/patterns/generate", headers=staff, json={"serial_number": "ONE-2", "brand_id": brand})
    assert lab.status_code == 200, lab.text
    assert [(e["actor"]["username"] == "boss", e["after"]["serials"]) for e in _events("label.create")] == [(False, "ONE-2"), (True, "ONE-1")]
    assert world.client.delete(f"/api/patterns/{lab.json()['id']}", headers=staff).status_code == 200
    (gone,) = _events("label.delete")
    assert gone["before"] == {"serials": "ONE-2"} and gone["target"] == f"brand:{brand}/pattern:{lab.json()['id']}"


@pytest.mark.parametrize("label_format", ["NH-C1", "classic"])
def test_a_preview_shows_sample_codes_and_a_download_the_real_ones(world, db, monkeypatch, label_format):
    """Any file of a job could be looked at as a preview, with its real, working codes and nothing logged."""
    brand, staff, job = _run(world, db, quantity=60, label_format=label_format)
    printed = []
    for name in ("build_sheet_pdf", "build_print_pdf"):
        real = getattr(print_api, name)
        monkeypatch.setattr(print_api, name, lambda *args, _real=real: printed.append(args[-1]) or _real(*args))
    issued = {codes.seed_of(p) for p in _labels(db, job)}
    url = f"/api/brand/print-jobs/{job['id']}/files"
    for index in (0, 1):
        answer = world.client.get(f"{url}/{index}", headers=staff, params={"brand_id": brand, "preview": True})
        assert answer.status_code == 200 and answer.content.startswith(b"%PDF")
    assert all(p["proof"] and p["serial_number"] == "PROOF" and p.get("label_format", "classic") == label_format
               for shown in printed for p in shown)
    assert not {p["seed"] for shown in printed for p in shown} & issued
    assert _events("printjob.download") == [] and {p["status"] for p in _labels(db, job)} == {codes.ALLOCATED}

    printed.clear()
    assert world.client.get(f"{url}/0", headers=staff, params={"brand_id": brand}).status_code == 200
    assert {p["seed"] for p in printed[0]} <= issued and len(_events("printjob.download")) == 1
    assert world.client.get(f"{url}/99", headers=staff, params={"brand_id": brand, "preview": True}).status_code == 404
