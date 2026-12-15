"""Who may do what, for the vendor side of the system.

The permission catalogue below is fixed in code. Roles are fixed sets of these permissions; there is
no per-company role editor yet. Every check denies by default.

Brand-side permissions are still the four checkboxes (labels, scans, warranties, offers) that
`brand_api.brand_scope` enforces; this module reports them in the same list so a client sees one
picture, and owns everything that concerns printing vendors.

Two conditions apply on top of the role:
  - a vendor only ever sees jobs assigned to its own organisation (`vendor_id`);
  - it can only be given or keep working on a brand's jobs while an engagement between the two is
    active. Revoking an engagement stops new work (accepting, downloading files) but never stops
    a vendor from declaring and closing a job it already holds, so the accounting can finish.
"""
from typing import Optional

from fastapi import HTTPException, Request

from database import get_db

# permission -> what it allows (also shown to admins)
CATALOGUE = {
    "job:read": "See jobs assigned to the vendor",
    "job:accept": "Accept a job and choose the press it will print on",
    "job:download": "Download the print files of a job",
    "job:declare": "Declare printed, rejected, voided or returned label ranges",
    "job:declare_reject": "Declare rejected or voided labels only",
    "job:close": "Close a job (attests files deleted and plates destroyed)",
    "press:manage": "Register the vendor's presses",
    "team:manage": "Add and remove the vendor's operators",
    "artwork:adjust": "Adjust label placement and replace artwork on assigned jobs",
}

VENDOR_ROLE_PERMISSIONS = {
    "vendor_admin": {"job:read", "job:accept", "job:download", "job:declare", "job:close",
                     "press:manage", "team:manage", "artwork:adjust"},
    "vendor_operator": {"job:read", "job:declare_reject"},
}

# Actions that need an active brand-vendor engagement to start or continue.
NEEDS_ENGAGEMENT = {"job:accept", "job:download", "artwork:adjust"}

# Only these outcomes may be declared with job:declare_reject.
REJECT_OUTCOMES = {"rejected", "voided"}


def permissions_of(account: dict) -> list[str]:
    """The permissions the account holds, for display. Godmode holds everything."""
    role = account.get("role")
    if role == "godmode":
        return sorted(CATALOGUE) + ["labels", "scans", "warranties", "offers"]
    if role in VENDOR_ROLE_PERMISSIONS:
        return sorted(VENDOR_ROLE_PERMISSIONS[role])
    if role in ("brand_admin", "brand_member"):
        return list(account.get("permissions", []))
    return []


def can(account: Optional[dict], permission: str) -> bool:
    if not account:
        return False
    if account.get("role") in VENDOR_ROLE_PERMISSIONS:
        return account.get("vendor_id") is not None and permission in VENDOR_ROLE_PERMISSIONS[account["role"]]
    return False


def require_vendor(request: Request, permission: str) -> dict:
    """The signed-in vendor account, or 401/403."""
    from auth import current_account
    account = current_account(request)
    if account is None:
        raise HTTPException(401, "Sign in required")
    if account.get("role") not in VENDOR_ROLE_PERMISSIONS or account.get("vendor_id") is None:
        raise HTTPException(403, "This is for printing vendors")
    if not can(account, permission):
        raise HTTPException(403, "Your role can't do this")
    return account


def engagement_active(brand_id: int, vendor_id: int) -> bool:
    return get_db().engagements.find_one({"brand_id": brand_id, "vendor_id": vendor_id, "status": "active"}) is not None


def vendor_job(request: Request, job_id: int, permission: str) -> tuple[dict, dict]:
    """(job, account) when this vendor account may use `permission` on this job, else an HTTP error.

    A job that belongs to another vendor answers 404, the same as a job that does not exist, so
    one vendor cannot learn which job numbers other vendors hold."""
    account = require_vendor(request, permission)
    job = get_db().print_jobs.find_one({"id": job_id, "vendor_id": account["vendor_id"]}, {"_id": 0})
    if not job:
        raise HTTPException(404, "Print job not found")
    if permission in NEEDS_ENGAGEMENT and not job.get("legacy") and not engagement_active(job["brand_id"], job["vendor_id"]):
        raise HTTPException(403, "This brand has ended its engagement with your company, so this job is closed to new work")
    return job, account
