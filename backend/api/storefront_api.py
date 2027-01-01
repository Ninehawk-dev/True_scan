"""What a brand shows a shopper after a genuine scan: a demo video, ad images, related products
and a link to their store.

Kept apart from verification. /api/verify is untouched and knows nothing about this: the scanner
asks for a storefront separately, once a scan has already succeeded, so a slow or missing
storefront can never delay or break a verification.

Two switches guard it:
  STOREFRONT_ENABLED=off on the engine turns the whole feature off at once, with no deploy.
  Each product's own state — off, demo (only the calibrated scanner sees it) or live.
"""
import os
import secrets
import tempfile
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field

import audit
import config
from auth import current_account
from api.brand_api import brand_scope
from database import destroy_cloudinary, get_db, get_next_id, upload_to_cloudinary

router = APIRouter()

MAX_IMAGE_BYTES = 6 * 1024 * 1024
MAX_IMAGES = 5
MAX_RELATED = 8
YOUTUBE_HOSTS = ("youtube.com", "www.youtube.com", "youtu.be", "m.youtube.com")


def _iso(value):
    return value.isoformat() if hasattr(value, "isoformat") else value


def enabled() -> bool:
    """The engine-wide switch. Off means no storefront reaches any scanner."""
    return config.STOREFRONT_ENABLED


def youtube_id(url: str) -> Optional[str]:
    """The video id in a YouTube link, or None. Only YouTube is accepted for now."""
    if not url:
        return None
    from urllib.parse import parse_qs, urlparse

    parsed = urlparse(url.strip())
    if parsed.hostname not in YOUTUBE_HOSTS:
        return None
    if parsed.hostname == "youtu.be":
        candidate = parsed.path.lstrip("/")
    elif parsed.path.startswith("/embed/") or parsed.path.startswith("/shorts/"):
        candidate = parsed.path.split("/")[2]
    else:
        candidate = (parse_qs(parsed.query).get("v") or [""])[0]
    candidate = candidate.split("?")[0].split("&")[0]
    return candidate if candidate and all(c.isalnum() or c in "-_" for c in candidate) else None


class RelatedItem(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    image_url: Optional[str] = Field(None, max_length=400)
    url: str = Field(max_length=400, pattern=r"^https://\S+$")


class Scope(BaseModel):
    """Which labels these blocks are for: a whole product, one batch, or named codes."""
    model_config = ConfigDict(str_strip_whitespace=True)

    kind: Literal["product", "batch", "serials"] = "product"
    batch_no: Optional[str] = Field(None, max_length=100)
    from_serial: Optional[str] = Field(None, max_length=60)
    to_serial: Optional[str] = Field(None, max_length=60)


class StorefrontBody(BaseModel):
    """Everything a brand can switch on for one product, batch or set of codes."""
    model_config = ConfigDict(str_strip_whitespace=True)

    product_name: str = Field(min_length=1, max_length=200)
    scope: Scope = Field(default_factory=Scope)
    state: Literal["off", "demo", "live"] = "off"
    show_video: bool = False
    show_carousel: bool = False
    show_store: bool = False
    show_related: bool = False
    video_url: Optional[str] = Field(None, max_length=400)
    store_url: Optional[str] = Field(None, max_length=400, pattern=r"^https://\S+$")
    store_label: Optional[str] = Field(None, max_length=40)
    related: list[RelatedItem] = Field(default_factory=list, max_length=MAX_RELATED)


def scope_key(product_name: str, scope: dict) -> str:
    """One settings record per product, batch or code range."""
    kind = (scope or {}).get("kind", "product")
    if kind == "batch":
        return f"{product_name}|batch|{(scope.get('batch_no') or '').strip()}"
    if kind == "serials":
        return f"{product_name}|serials|{(scope.get('from_serial') or '').strip()}|{(scope.get('to_serial') or '').strip()}"
    return f"{product_name}|product"


def scope_label(scope: dict) -> str:
    kind = (scope or {}).get("kind", "product")
    if kind == "batch":
        return f"batch {scope.get('batch_no')}"
    if kind == "serials":
        first, last = scope.get("from_serial"), scope.get("to_serial")
        return f"code {first}" if first == last else f"codes {first} to {last}"
    return "every code of this product"


def _doc(brand_id: int, key: str) -> Optional[dict]:
    return get_db().storefronts.find_one({"brand_id": brand_id, "key": key}, {"_id": 0})


def _covers(doc: dict, pattern: dict) -> bool:
    scope = doc.get("scope") or {"kind": "product"}
    kind = scope.get("kind", "product")
    product = pattern.get("product") or {}
    if kind == "batch":
        return (product.get("batch_no") or "").strip().lower() == (scope.get("batch_no") or "").strip().lower()
    if kind == "serials":
        serial = (pattern.get("serial_number") or "").upper()
        return bool(serial) and (scope.get("from_serial") or "").upper() <= serial <= (scope.get("to_serial") or "").upper()
    return True


def _any_label(brand_id: int, product_name: str, scope: dict) -> bool:
    """Whether the brand has even one label these blocks would show for."""
    labels = get_db().patterns.find({"brand_id": brand_id, "product.name": product_name},
                                    {"_id": 0, "product": 1, "serial_number": 1})
    return any(_covers({"scope": scope}, p) for p in labels)


# The narrower the setting, the more it wins: one code beats its batch, which beats the product.
_PRECEDENCE = {"serials": 0, "batch": 1, "product": 2}


#: What a record holds before its settings are saved. An image uploaded without pressing Save
#: creates a record with images only; without these the dashboard page crashed on it.
_UNSAVED = {"state": "off", "show_video": False, "show_carousel": False, "show_store": False,
            "show_related": False, "images": [], "related": [], "video_url": None, "store_url": None,
            "store_label": None}


def _out(doc: dict) -> dict:
    out = {**_UNSAVED, **{k: _iso(v) for k, v in doc.items() if k != "_id"}}
    out["video_id"] = youtube_id(doc.get("video_url") or "")
    out["scope"] = doc.get("scope") or {"kind": "product"}
    out["scope_label"] = scope_label(out["scope"])
    return out


# ── Brand side ────────────────────────────────────────────────────────────

@router.get("/api/brand/storefront")
def get_storefront(request: Request, product: str = Query(..., max_length=200), kind: str = Query("product"),
                   batch_no: Optional[str] = Query(None), from_serial: Optional[str] = Query(None),
                   to_serial: Optional[str] = Query(None), brand_id: Optional[int] = Query(None)):
    brand = brand_scope(request, "offers", brand_id)
    scope = {"kind": kind, "batch_no": batch_no, "from_serial": from_serial, "to_serial": to_serial}
    doc = _doc(brand, scope_key(product, scope))
    return _out(doc) if doc else {"product_name": product, "scope": scope, "scope_label": scope_label(scope),
                                  "state": "off", "show_video": False, "show_carousel": False,
                                  "show_store": False, "show_related": False, "images": [], "related": [],
                                  "video_url": None, "video_id": None, "store_url": None, "store_label": None}


@router.get("/api/brand/storefronts")
def list_storefronts(request: Request, brand_id: Optional[int] = Query(None)):
    """Everything this brand has set up, narrowest first."""
    brand = brand_scope(request, "offers", brand_id)
    docs = list(get_db().storefronts.find({"brand_id": brand}, {"_id": 0}))
    docs.sort(key=lambda d: (_PRECEDENCE.get((d.get("scope") or {}).get("kind", "product"), 2), d.get("product_name", "")))
    return [_out(d) for d in docs]


@router.put("/api/brand/storefront")
def save_storefront(body: StorefrontBody, request: Request, brand_id: Optional[int] = Query(None)):
    brand = brand_scope(request, "offers", brand_id)
    if body.show_video and body.video_url and not youtube_id(body.video_url):
        raise HTTPException(422, "That isn't a YouTube link. Paste the link from the video's Share button.")
    scope = body.scope.model_dump(mode="json")
    if scope["kind"] == "batch" and not scope.get("batch_no"):
        raise HTTPException(422, "Choose the batch these blocks are for.")
    if scope["kind"] == "serials" and not (scope.get("from_serial") and scope.get("to_serial")):
        raise HTTPException(422, "Enter the code, or the first and last of the range.")
    key = scope_key(body.product_name, scope)
    existing = _doc(brand, key) or {}
    # A mistyped code would save blocks no shopper ever sees. Switching old ones off is always allowed.
    if not (existing and body.state == "off") and not _any_label(brand, body.product_name, scope):
        raise HTTPException(422, "None of your labels match this. Check the product, batch or codes.")
    doc = {
        "id": existing.get("id") or get_next_id("storefronts"),
        "brand_id": brand, "key": key, **body.model_dump(mode="json"),
        "images": existing.get("images", []),
        "updated_at": datetime.utcnow(), "updated_by": current_account(request)["username"],
    }
    get_db().storefronts.update_one({"brand_id": brand, "key": key}, {"$set": doc}, upsert=True)
    audit.record(request, "shopper_screen.save", f"brand:{brand}/shopper_screen:{doc['id']}",
                 before={"state": existing.get("state", "off")} if existing else None,
                 after={"product": body.product_name, "covers": scope_label(scope), "state": body.state})
    return _out(doc)


@router.delete("/api/brand/storefront")
def remove_storefront(request: Request, product: str = Query(..., max_length=200), kind: str = Query("product"),
                      batch_no: Optional[str] = Query(None), from_serial: Optional[str] = Query(None),
                      to_serial: Optional[str] = Query(None), brand_id: Optional[int] = Query(None)):
    """Take one set of blocks away, with its pictures. A wider one, for the batch or the product, shows again."""
    brand = brand_scope(request, "offers", brand_id)
    scope = {"kind": kind, "batch_no": batch_no, "from_serial": from_serial, "to_serial": to_serial}
    doc = _doc(brand, scope_key(product, scope))
    if not doc:
        raise HTTPException(404, "Nothing saved for this product yet")
    get_db().storefronts.delete_one({"brand_id": brand, "key": doc["key"]})
    for image in doc.get("images", []):
        try:
            destroy_cloudinary(image["public_id"])
        except Exception:
            pass  # the record is what matters; a stray file can be cleaned up later
    audit.record(request, "shopper_screen.remove", f"brand:{brand}/shopper_screen:{doc.get('id')}",
                 before={"product": product, "covers": scope_label(scope), "state": doc.get("state", "off")})
    return {"removed": True}


@router.post("/api/brand/storefront/images")
async def add_image(request: Request, product: str = Form(..., max_length=200), file: UploadFile = File(...),
                    kind: str = Form("product"), batch_no: Optional[str] = Form(None),
                    from_serial: Optional[str] = Form(None), to_serial: Optional[str] = Form(None),
                    brand_id: Optional[int] = Query(None)):
    """One carousel image. Served at a capped width so a shopper's screen stays light."""
    brand = brand_scope(request, "offers", brand_id)
    scope = {"kind": kind, "batch_no": batch_no, "from_serial": from_serial, "to_serial": to_serial}
    key = scope_key(product, scope)
    doc = _doc(brand, key)
    if doc and len(doc.get("images", [])) >= MAX_IMAGES:
        raise HTTPException(422, f"Up to {MAX_IMAGES} images. Remove one first.")
    if not (file.content_type or "").startswith("image/"):
        raise HTTPException(422, "That file isn't an image.")
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(413, "Images can be up to 6 MB.")
    tmp = tempfile.NamedTemporaryFile(suffix=os.path.splitext(file.filename or "")[1] or ".jpg",
                                      delete=False, dir=config.DATA_DIR)
    tmp.write(data)
    tmp.close()
    try:
        stored = upload_to_cloudinary(tmp.name, folder="phonecdp/storefront",
                                      public_id=f"sf_{brand}_{secrets.token_hex(6)}")
    finally:
        try:
            os.remove(tmp.name)
        except OSError:
            pass
    image = {"url": stored["secure_url"], "public_id": stored["public_id"]}
    images = (doc or {}).get("images", []) + [image]
    get_db().storefronts.update_one({"brand_id": brand, "key": key},
                                    {"$set": {"images": images, "product_name": product, "brand_id": brand,
                                              "key": key, "scope": scope,
                                              "id": (doc or {}).get("id") or get_next_id("storefronts"),
                                              "updated_at": datetime.utcnow()}}, upsert=True)
    return {"images": images}


@router.delete("/api/brand/storefront/images")
def remove_image(request: Request, product: str = Query(..., max_length=200), url: str = Query(..., max_length=400),
                 kind: str = Query("product"), batch_no: Optional[str] = Query(None),
                 from_serial: Optional[str] = Query(None), to_serial: Optional[str] = Query(None),
                 brand_id: Optional[int] = Query(None)):
    brand = brand_scope(request, "offers", brand_id)
    key = scope_key(product, {"kind": kind, "batch_no": batch_no, "from_serial": from_serial, "to_serial": to_serial})
    doc = _doc(brand, key)
    if not doc:
        raise HTTPException(404, "Nothing saved for this product yet")
    keep = [i for i in doc.get("images", []) if i["url"] != url]
    gone = [i for i in doc.get("images", []) if i["url"] == url]
    get_db().storefronts.update_one({"brand_id": brand, "key": key}, {"$set": {"images": keep}})
    for image in gone:
        try:
            destroy_cloudinary(image["public_id"])
        except Exception:
            pass  # the record is what matters; a stray file can be cleaned up later
    return {"images": keep}


# ── What a shopper's app asks for ─────────────────────────────────────────

@router.get("/api/products/{pattern_id}/storefront")
def storefront_for_label(pattern_id: int, request: Request):
    """The blocks to show after a genuine scan of this label, or nothing at all.

    Returns nothing unless the engine-wide switch is on and the brand has published. A product set
    to "demo" is returned only to the calibrated scanner, which sends the calibration passcode.
    """
    if not enabled():
        return {"storefront": None}
    db = get_db()
    pattern = db.patterns.find_one({"id": pattern_id}, {"_id": 0})
    product_name = ((pattern or {}).get("product") or {}).get("name")
    if not pattern or not product_name:
        return {"storefront": None}
    candidates = [d for d in db.storefronts.find({"brand_id": pattern.get("brand_id"), "product_name": product_name}, {"_id": 0})
                  # A record with no state yet (images uploaded, never saved) is off, not published:
                  # it used to pass this test and then fail the request for every shopper.
                  if (d.get("state") or "off") != "off" and _covers(d, pattern)]
    candidates.sort(key=lambda d: _PRECEDENCE.get((d.get("scope") or {}).get("kind", "product"), 2))
    doc = candidates[0] if candidates else None
    if not doc:
        return {"storefront": None}
    if doc["state"] == "demo":
        given = request.headers.get("x-calibration-passcode", "").strip()
        if not (config.CALIBRATION_PASSCODE and secrets.compare_digest(given, config.CALIBRATION_PASSCODE)):
            return {"storefront": None}
    brand = db.brands.find_one({"id": pattern.get("brand_id")}, {"_id": 0, "name": 1}) or {}
    return {"storefront": {
        "brand_name": brand.get("name"),
        "video_id": youtube_id(doc.get("video_url") or "") if doc.get("show_video") else None,
        "images": [i["url"] for i in doc.get("images", [])] if doc.get("show_carousel") else [],
        "store_url": doc.get("store_url") if doc.get("show_store") else None,
        "store_label": doc.get("store_label") or (f"Shop {brand.get('name')}" if doc.get("show_store") else None),
        "related": [r for r in doc.get("related", [])] if doc.get("show_related") else [],
    }}
