"""Upgrading data made by earlier versions."""
from datetime import datetime

import auth
import codes
import migration


def _legacy_world(db):
    """A brand, a 'partner' account, an old job with plain-seed codes, and a sample label."""
    db.brands.insert_one({"id": 1, "name": "Acme", "created_at": datetime.utcnow()})
    db.accounts.insert_one({"id": 5, "username": "old.partner", "role": "partner", "brand_id": 1, "company": "Old Press Co",
                            "password_hash": auth.hash_password("a-long-password-1"), "must_change_password": False,
                            "permissions": [], "created_at": datetime.utcnow()})
    for i in range(3):
        db.patterns.insert_one({"id": 10 + i, "seed": 1000 + i, "serial_number": f"OLD{i}", "brand_id": 1, "print_job_id": 7,
                                "pattern_size": 512, "block_size": 16, "created_at": datetime.utcnow()})
    db.print_jobs.insert_one({"id": 7, "brand_id": 1, "name": "Old run", "config_id": 1, "quantity": 3, "per_file": 25,
                              "serials": ["OLD0", "OLD1", "OLD2"], "pattern_ids": [10, 11, 12], "partner_account_id": 5,
                              "partner_name": "Old Press Co", "status": "ready", "downloads": [], "created_at": datetime.utcnow()})
    db.patterns.insert_one({"id": 20, "seed": 5555, "serial_number": "SOLO", "brand_id": 1, "created_at": datetime.utcnow()})


def test_partner_becomes_a_vendor_with_an_engagement(db):
    _legacy_world(db)
    summary = migration.run()
    assert summary["vendors_created"] == 1
    account = db.accounts.find_one({"id": 5})
    vendor = db.vendors.find_one({"id": account["vendor_id"]})
    assert account["role"] == "vendor_admin" and account["brand_id"] is None and vendor["name"] == "Old Press Co"
    engagement = db.engagements.find_one({"brand_id": 1, "vendor_id": vendor["id"]})
    assert engagement["status"] == "active"


def test_old_jobs_are_kept_and_marked_legacy(db):
    _legacy_world(db)
    migration.run()
    job = db.print_jobs.find_one({"id": 7})
    vendor_id = db.accounts.find_one({"id": 5})["vendor_id"]
    assert job["vendor_id"] == vendor_id and job["status"] == "accepted" and job["legacy"] is True
    assert "partner_account_id" not in job and "partner_name" not in job
    assert all(p["vendor_id"] == vendor_id for p in db.patterns.find({"print_job_id": 7}))


def test_old_codes_are_encrypted_and_still_found_by_their_seed(db):
    _legacy_world(db)
    migration.run()
    row = db.patterns.find_one({"id": 11})
    assert "seed" not in row and row["seed_enc"] and row["token_enc"] and row["status"] == codes.LEGACY_ACTIVE
    assert codes.seed_of(row) == 1001
    assert codes.find_by_seed(1001)["id"] == 11 and codes.find_by_token(codes.token_of(row))["id"] == 11
    assert codes.find_by_seed(424242) is None


def test_old_codes_can_be_found_before_the_upgrade_too(db):
    _legacy_world(db)
    assert codes.find_by_seed(1001)["id"] == 11 and codes.seed_of(db.patterns.find_one({"id": 11})) == 1001


def test_running_twice_changes_nothing_more(db):
    _legacy_world(db)
    migration.run()
    before = {p["id"]: (p["seed_enc"], p["token_hash"]) for p in db.patterns.find({})}
    second = migration.run()
    assert second["vendors_created"] == 0 and second["jobs_updated"] == 0 and second["codes"]["converted"] == 0
    assert before == {p["id"]: (p["seed_enc"], p["token_hash"]) for p in db.patterns.find({})}
    assert db.vendors.count_documents({}) == 1 and db.engagements.count_documents({}) == 1


def test_a_held_lock_skips_the_run(db):
    _legacy_world(db)
    db.migrations.insert_one({"_id": "lock", "at": datetime.utcnow()})
    assert migration.run() == {}
    assert db.accounts.find_one({"id": 5})["role"] == "partner"
    db.migrations.delete_one({"_id": "lock"})
    assert migration.run()["vendors_created"] == 1


def test_a_stale_lock_from_a_crashed_run_is_taken_over(db):
    from datetime import timedelta
    _legacy_world(db)
    db.migrations.insert_one({"_id": "lock", "at": datetime.utcnow() - timedelta(minutes=30)})
    assert migration.run()["vendors_created"] == 1


def test_codes_without_a_brand_are_left_alone(db):
    db.patterns.insert_one({"id": 1, "seed": 77, "serial_number": "NOBRAND", "brand_id": None, "created_at": datetime.utcnow()})
    migration.run()
    assert db.patterns.find_one({"id": 1})["seed"] == 77


def test_new_seeds_never_collide_with_old_ones(db):
    _legacy_world(db)
    taken = {1000, 1001, 1002, 5555}
    for _ in range(20):
        assert not taken & set(codes._unused_seeds(200))
