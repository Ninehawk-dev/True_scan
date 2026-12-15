"""The worker loop: hourly anchors, retries, and a handler that fails."""
from datetime import datetime, timedelta

import audit
import jobqueue
import worker


def test_recurring_jobs_are_queued_once_per_hour(db):
    now = datetime(2026, 1, 1, 10, 15)
    worker.schedule_recurring(now)
    worker.schedule_recurring(now + timedelta(minutes=20))
    assert db.jobs.count_documents({"type": "audit.anchor"}) == 1
    worker.schedule_recurring(now + timedelta(hours=1))
    assert db.jobs.count_documents({"type": "audit.anchor"}) == 2


def test_anchor_job_writes_the_newest_audit_hash(db):
    audit.record(None, "test.event")
    worker.schedule_recurring()
    assert worker.run_once("test-worker") is True
    assert db.jobs.find_one({"type": "audit.anchor"})["status"] == "done"
    assert db.jobs.find_one({"type": "audit.anchor"})["result"]["seq"] == 1


def test_old_scan_locations_are_cleared_after_twelve_months_but_the_scan_stays(db):
    now = datetime(2026, 12, 16, 9, 0)
    here = {"lat": 22.7, "lng": 75.8, "accuracy_m": 8}
    db.verifications.insert_many([
        {"id": 1, "created_at": now - timedelta(days=400), "location": dict(here), "location_status": "shared", "verdict": "AUTHENTIC"},
        {"id": 2, "created_at": now - timedelta(days=30), "location": dict(here), "location_status": "shared", "verdict": "AUTHENTIC"},
        {"id": 3, "created_at": now - timedelta(days=500), "location": None, "location_status": "declined", "verdict": "AUTHENTIC"},
    ])
    assert worker.clear_old_locations(now) == 1
    old, recent, refused = (db.verifications.find_one({"id": i}) for i in (1, 2, 3))
    assert old["location"] is None and old["location_status"] == "expired" and old["verdict"] == "AUTHENTIC"
    assert recent["location"] == here and recent["location_status"] == "shared"
    assert refused["location_status"] == "declined"      # nothing to clear, and its reason is kept
    assert worker.clear_old_locations(now) == 0


def test_the_cleanup_is_queued_once_a_day(db):
    now = datetime(2026, 1, 1, 10, 15)
    worker.schedule_recurring(now)
    worker.schedule_recurring(now + timedelta(hours=3))
    assert db.jobs.count_documents({"type": "scans.clear_old_locations"}) == 1
    worker.schedule_recurring(now + timedelta(days=1))
    assert db.jobs.count_documents({"type": "scans.clear_old_locations"}) == 2


def test_idle_worker_reports_nothing_to_do(db):
    assert worker.run_once("test-worker") is False


def test_a_failing_handler_is_retried_not_fatal(db, monkeypatch):
    def broken(payload):
        raise RuntimeError("boom")

    monkeypatch.setitem(worker.HANDLERS, "demo.fail", broken)
    jobqueue.enqueue("demo.fail", max_attempts=2)
    assert worker.run_once("w") is True            # the worker survives the exception
    row = db.jobs.find_one({"type": "demo.fail"})
    assert row["status"] == "queued" and "boom" in row["last_error"]


def test_unknown_job_types_are_left_alone(db):
    jobqueue.enqueue("nobody.handles.this")
    assert worker.run_once("w") is False
    assert db.jobs.find_one({})["status"] == "queued"
