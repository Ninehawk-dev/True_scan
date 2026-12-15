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
