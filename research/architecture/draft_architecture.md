# TrueScan: end-to-end system architecture

Status: **design, not yet implemented.** Written 2026-12-15 after reading the whole repo.
Scope: Phase 1 (code generation, tracking, customer verification) and Phase 2 (automated print-quality check).

Inputs this design is built on:

| Decision | Choice |
|---|---|
| What the label carries | QR code **plus** the existing copy-detection pattern (CDP) |
| Volume, first year | up to about 1 lakh codes a month (about 3,300 a day) |
| Phase 2 hardware | not decided, so one print-check API serves both an inline camera and a handheld station |

Anything not decided is written as a `[PLACEHOLDER]` and is never invented: the verify domain, the WhatsApp number, the hosting budget, the vendor list.

---

## 1. Goals and what the design leans on

1. Each brand gets its own login and dashboard and generates codes for its products.
2. The brand assigns codes to a printing vendor and tracks **assigned, printed, rejected and pending**.
3. Every code has a unique identity, and its record is stored **encrypted**.
4. Brand, vendor and customer each get their own access and permissions.
5. A customer verifies a product through **web or WhatsApp**.
6. **Every scan is recorded**, so duplicate scans and suspicious activity can be found.
7. Phase 2: every printed code is checked right after printing, and printed quantity becomes **measured**.

**Design stance.** The copy-detection photo check is useful but not strong enough to carry everything alone: the repo's own research notes a moiré margin of −0.013, and photocopies that scored AUTHENTIC. So the design leans first on **code lifecycle plus scan history**, which is deterministic, and uses CDP as a second layer.

---

## 2. Where the repo stands today

| Need | Today | Gap |
|---|---|---|
| Brand login and dashboard | Roles `brand_admin`, `brand_member`, `partner`, `godmode`. scrypt passwords, hashed session tokens, per-brand scoping through `brand_scope()` (`backend/api/brand_api.py:25`) | No MFA. The brute-force limiter is in memory only. `accounts.username` and `sessions.token_hash` have no indexes |
| Generate codes | Print jobs create all codes up front (`backend/api/print_api.py:313`) | The code is a 31-bit random seed behind a **hard-coded Feistel key** (`algorithm/cdp_engine.py:2386`), so anyone with the source can mint valid-looking codes. No brand or product inside the code. No unique index on `seed`. Eight strings decode to the same seed |
| Assign to a vendor | `partner_account_id` is set per job | The vendor is one account, not an organisation with operators and several brands |
| Assigned / printed / pending | Job status is always `"ready"` (`print_api.py:349`). Only a download log exists | No lifecycle, no "mark printed", no reconciliation |
| Encrypted records | Nothing encrypted. Seeds, scans and warranty PII are plaintext. Scan photos are at public Cloudinary URLs | Needs field encryption, blind-index lookups and private media |
| Customer verify, web | `POST /api/verify` takes a photo and runs the CDP engine. The webapp is wired to it | Needs our app and a photo, so a plain phone camera can't open it. Undecodable scans are not logged. No rate limit |
| Customer verify, WhatsApp | Not present | Everything is new |
| Scan record and duplicate detection | Scans are stored with location and scores. `compute_alerts` (`brand_api.py:102`) flags issues only when the dashboard is read | No IP, device or channel stored. Nothing is decided at scan time. No "scanned N times" rule |
| Phase 2 print check | Reusable pieces: `assess_capture_quality`, `decode_dm_zxing`, `_ncc_thumbnail`, `cdp_analytics` per-block maps | No grading, no station identity, no results API |
| Infrastructure | One gunicorn worker on the Render free tier. A silent fallback to a local JSON DB on an ephemeral disk. PDFs and verification run inside the request | Needs a worker queue, a paid database, fail-closed storage and secrets out of code |

Known engine weaknesses that shape the design: batch verify is broken (`verify_pattern_legacy`), a published "image" model never applies to live scans (`published_model.py` does not pass texture data), and the engine constants are unversioned.

---

## 3. Actors and permissions

```mermaid
flowchart LR
  PA[Platform admin<br/>MFA, audited] --> B[Brand org]
  PA --> V[Vendor org]
  B -->|assigns job| V
  B --- BA[brand_admin]
  B --- BM[brand_member<br/>labels / scans / warranties / offers]
  V --- VA[vendor_admin]
  V --- VO[vendor_operator]
  V --- ST[Print-check station<br/>device key, Phase 2]
  C[Customer<br/>anonymous] -.web or WhatsApp.-> API[(API)]
```

| Actor | Can do | Cannot do |
|---|---|---|
| Platform admin (today's godmode, moved into the DB, MFA) | Create brands and vendors, support access, see the audit log | Act without leaving an audit entry |
| `brand_admin` | Everything for its own brand: products, jobs, team, vendor assignment, recalls, offers | See another brand |
| `brand_member` | Only the permissions it was given: `labels`, `scans`, `warranties`, `offers` | Manage the team |
| `vendor_admin` / `vendor_operator` | See jobs assigned to its org (across brands), accept, download print files, declare printed counts and wastage | See scan data, products beyond what the print file shows, or any code secret |
| Print-check station | Post results for open jobs of **its own vendor** | Read anything else |
| Customer | Verify a code, report, claim a warranty or offer | Anything else. Identified only by channel: a device cookie, or a hashed WhatsApp number |

A vendor org may serve several brands, and a brand may use several vendors. A job is the only link between them.

---

## 4. Components

```mermaid
flowchart TB
  subgraph Clients
    BD[Brand dashboard<br/>React]
    VP[Vendor portal<br/>same React app, vendor routes]
    VW[Verify web app<br/>React, /q/token]
    WA[WhatsApp user]
    PS[Print-station agent<br/>Python on vendor PC]
  end
  subgraph Cloud["Backend (Render)"]
    API[FastAPI API<br/>stateless, 2 instances]
    WK[Worker<br/>same Docker image]
    Q[(Job queue<br/>Mongo collection)]
  end
  DB[(MongoDB Atlas, Mumbai<br/>field-encrypted)]
  OBJ[(Private object storage<br/>signed, expiring URLs)]
  META[Meta WhatsApp<br/>Cloud API]

  BD --> API
  VP --> API
  VW --> API
  WA --> META --> API
  PS -->|signed with station key| API
  API --> DB
  API --> Q
  Q --> WK
  WK --> DB
  WK --> OBJ
  WK --> META
```

- **Kept:** FastAPI, the two React apps, MongoDB.
- **New:** a **worker** process (a Render background worker running the same image). It does the slow jobs: code generation, print PDFs, CDP photo verification and WhatsApp replies. The API stays quick, and the 120 s request timeouts go away.
- **Queue:** a Mongo collection with atomic `find_one_and_update`. At this volume it avoids adding Redis.
- **Fail closed:** in production the silent fallback to the local JSON database is removed. If the database is down, the API says so.

---

## 5. Code identity

### 5.1 What is printed

```
┌─────────────────────────────────────────────┐
│  QR  → https://[VERIFY-DOMAIN]/q/<token>    │
│  SecureCode block: DataMatrix pair + CDP    │
└─────────────────────────────────────────────┘
```

- **`token`** is 96 random bits from `secrets.token_bytes`, Base32-encoded into 20 characters. It is not derived from any key, so a source-code leak mints nothing, and guessing one is not feasible.
- The **SecureCode block** stays as it is today. Its seed is still random but is now **bound to the token** in the database. A photo check must decode a DataMatrix seed that equals the seed stored for the scanned token. This stops someone pairing a real QR with a copied pattern.
- Small engine changes this needs, all in `algorithm/cdp_engine.py`:
  - move the Feistel key out of source into a secret (`:2386`);
  - fix the aliasing where the first character is masked by `& 0xFFFFFFFF` at decode, so eight strings decode to one seed (`:2521`);
  - add a unique index on `seed`.
- Research item for later: aligning from the QR's own finder patterns, so the DataMatrix pair could eventually be dropped.

### 5.2 What is stored (`codes` collection)

| Field | Form | Why |
|---|---|---|
| `token_hash` | `HMAC-SHA256(pepper, token)` | Blind index: look a code up without storing the token readable. **Unique index** |
| `token_enc`, `seed_enc` | AES-256-GCM, per-record data key wrapped by a master key from the secret store (envelope encryption) | A database leak reveals no printable tokens or seeds |
| `brand_id`, `product_id`, `job_id`, `serial`, `status`, timestamps | plain | Filtering and reporting |

Existing `patterns` rows are migrated into `codes` in Phase 1A. Until then both can exist side by side.

---

## 6. Code lifecycle

```mermaid
stateDiagram-v2
  [*] --> GENERATED
  GENERATED --> ALLOCATED: added to a job, vendor set
  ALLOCATED --> RELEASED: vendor accepted, print files downloaded
  RELEASED --> PRINTED_OK
  RELEASED --> REJECTED: defect
  RELEASED --> VOIDED: destroyed or returned unused
  PRINTED_OK --> ACTIVATED: optional, packed or shipped
  PRINTED_OK --> IN_MARKET: first customer scan
  ACTIVATED --> IN_MARKET
  IN_MARKET --> FLAGGED: risk rule fires
  IN_MARKET --> RECALLED
  FLAGGED --> BLOCKED: brand decision
```

- Status lives on each code. Counts roll up per job and show live on both dashboards: **assigned, released, printed, rejected, voided, pending**.
- **Reconciliation:** `allocated = printed_ok + rejected + voided + unused`. When a job closes, any gap raises an alert to the brand.
  - Phase 1: the numbers come from the vendor's declarations.
  - Phase 2: the numbers come from print-check measurements.
- Recalls (`backend/api/recall_api.py`) already exist and map onto `RECALLED`.
- ACTIVATED is optional. Whether the brand wants a pack or ship scan is open `[PLACEHOLDER]`.

---

## 7. Vendor accountability

1. The vendor must **accept** a job before files unlock.
2. Print files go out through **signed, expiring links**. Every download is logged (this already exists in `downloads[]`), and each file is watermarked with the job number and serial range.
3. The vendor declares printed count and wastage, with defect reasons. In Phase 2 the station posts per-code results instead.
4. Signals that point at a vendor, each attributed to the job:
   - a customer scans a code that is `RELEASED` but never `PRINTED_OK`: a leak or an over-print;
   - print check sees the same code twice: duplicate printing;
   - a reconciliation gap at job close.
5. Signals accumulate into a vendor scorecard shown to the brand.

---

## 8. Customer verification

### 8.1 Two levels

| Level | How | What it proves |
|---|---|---|
| **1. Instant** | Any phone camera opens the QR link. The page looks up `token_hash` | The code is registered, printed, and how often and where it was scanned |
| **2. Photo check** | A "Check the print" button opens photo capture. The worker runs the CDP engine and requires the seed to match the token | The label is the original print, not a photocopy |

Level 1 answers:

- **Genuine**: registered, printed, first scan.
- **Scanned before**: "scanned N times, first on `<date>` in `<city>`". The wording is calm and does not accuse.
- **Could not verify**: unknown token. Never shown as "counterfeit".
- **Recalled**: the recall notice, which already exists in `recall_api.py`.

### 8.2 WhatsApp

```mermaid
sequenceDiagram
  participant C as Customer
  participant M as Meta Cloud API
  participant A as API (webhook)
  participant Q as Queue / Worker
  C->>M: "VERIFY <token>" or a photo of the label
  M->>A: webhook (signature checked)
  A->>Q: enqueue scan
  Q->>Q: Level 1 lookup, or Level 2 photo check
  Q->>M: reply with result
  M->>C: result message
```

- The verify web page offers a "Verify on WhatsApp" link that opens a chat with the message pre-filled.
- Customer phone numbers are stored only as HMAC hashes.

### 8.3 Every scan writes a record

`token_hash`, channel (web or whatsapp), time, hashed IP, coarse geo from the IP, GPS only with consent, device cookie id, user agent, the result, and the risk reasons. **Unknown-token and undecodable scans are logged too**, which they are not today.

### 8.4 Risk rules at scan time

These replace the read-time `compute_alerts` (`brand_api.py:102`) and feed both the customer's answer and the brand's alert list:

- token unknown, or not yet `PRINTED_OK`;
- too many distinct devices or numbers on one token;
- impossible travel: scans too far apart for the time between them (the repo already uses 100 km in 6 h);
- a burst of scans from one IP;
- a recalled batch.

**Rate limits** apply per IP and per token, kept in a Mongo TTL collection so they hold across instances.

---

## 9. Security baseline

- **Secrets** only from env or a secret store: database URI, master key, pepper, Feistel key, WhatsApp app secret. None in source.
- **MFA (TOTP)** for platform, brand and vendor admins. The login limiter moves into the database so it survives restarts and multiple instances.
- **Audit log:** append-only and hash-chained so tampering shows. It records logins, job create, assign and accept, downloads, status changes and key changes.
- **Private storage:** scan photos, check photos and print PDFs sit in private storage and are served by signed, expiring URLs.
- **PII:** warranty name and email are field-encrypted.
- **Indexes:** `brand_id`, `job_id`, `token_hash` (unique), `seed` (unique), `accounts.username`, `sessions.token_hash`. **TTL** on sessions and rate limits.
- **Webhooks:** WhatsApp signature verified, and unsigned calls rejected.

---

## 10. Scale and hosting

- About 3,300 codes a day is small for MongoDB. The heavy parts are PDF building and CDP verification, and both move to the worker.
- Starting shape: two web instances and one worker on Render, and an Atlas M10 cluster in Mumbai. Growth means adding worker instances, not redesign.
- The hosting budget is a `[PLACEHOLDER]`.

---

## 11. Phase 2: print check

```mermaid
flowchart LR
  CAM[Inline camera<br/>or handheld scanner] --> AG[Station agent<br/>buffers offline]
  AG -->|signed batch| API[Print-check API]
  API --> CHK{Checks}
  CHK -->|QR decodes, grade ok| OK[PRINTED_OK]
  CHK -->|wrong job| WR[REJECTED: wrong code]
  CHK -->|seen before| DUP[REJECTED: duplicate]
  CHK -->|low contrast, streak, void| DEF[REJECTED: defect]
  OK --> REC[Job counts reconcile]
  WR --> REC
  DUP --> REC
  DEF --> REC
```

- **One API** serves both hardware options: `POST /api/print-check/jobs/{id}/results` takes a batch of per-code results. Each carries the decoded token, QR grade, DataMatrix readability, pattern quality score, an optional sample image, the station id and a timestamp. Calls are signed with the station key.
- **Station agent:** a small Python app on the vendor's PC. It reads frames from an inline camera or from a desk station, and buffers results when the connection drops.
- **Checks and what they build on:**

| Check | Built from |
|---|---|
| QR readable, graded | An OpenCV approximation of ISO 15415 contrast and modulation. Neither decoder in the repo provides grading today |
| Image quality (blur, brightness, overexposure) | `assess_capture_quality` |
| DataMatrix decode effort | `decode_dm_zxing`, which already records which preprocessing worked |
| **Wrong code**: token not in this job | Database lookup |
| **Duplicate print**: token already seen | Database lookup |
| Pattern matches reference | `_ncc_thumbnail`, and `cdp_analytics.compute_per_block_scores` plus `render_delta_map` to localise streaks and voids |

- **Caveats to settle before relying on it:**
  - The CDP pattern is only about 89 printer dots wide at 300 DPI, and its colour DataMatrix modules may read poorly on a mono or narrow-LED line camera. This needs testing with the actual press and camera.
  - Generation and verification times are not measured anywhere in the repo yet. They should be measured before choosing inline against handheld.

---

## 12. Phases

| Phase | Contents |
|---|---|
| **0. Foundations** | Secrets out of code. Fail-closed database, indexes. Worker and queue. Field-encryption helper, audit log, rate limiting. Fix batch verify |
| **1A. Codes and lifecycle** | `codes` collection with token and encryption. QR on the artwork PDF. Job lifecycle: accept, mark printed, wastage, reconcile. Vendor orgs. Assigned, printed and pending counts on the dashboards |
| **1B. Customer verify** | `/q/<token>` Level 1 page, then Level 2 photo check through the worker. Risk rules at scan time and richer scan records |
| **1C. WhatsApp** | Cloud API webhook and bot replies |
| **2. Print check** | API, station agent, grading, reconciliation driven by measurements |

Each phase ends with a working end-to-end run before the next starts. The order is a recommendation, and it can be changed.

---

## 13. Files the implementation will touch

- **Backend:** `backend/api/print_api.py` (lifecycle, vendor endpoints), `backend/app.py` (`/api/verify`, scan logging, plaintext paths), `backend/auth.py` (vendor roles, MFA, database limiter, station keys), `backend/database.py` (indexes, fail-closed, queue), `backend/artwork.py` (QR on the label), `algorithm/cdp_engine.py` (Feistel key, decode aliasing).
- **New backend files:** `backend/crypto.py`, `backend/worker.py`, `backend/audit.py`, `backend/api/codes_api.py`, `scan_api.py`, `whatsapp_api.py`, `printcheck_api.py`.
- **Frontend:** `frontend/dashboard/src/screens/partner/*` (accept, mark printed, counts), the brand `Bulk` and `BrandJob` screens (counts, reconciliation), the alerts screen, and a new `/q/:token` route in `frontend/webapp`.
- **Reuse, not rewrite:** `brand_scope()` (`brand_api.py:25`), `clean_location` (`brand_api.py:85`), `compute_alerts` logic (`brand_api.py:102`), `reserve_ids` (`database.py:124`), the `recall_events` pattern as the model for the audit log, `assess_capture_quality`, `decode_dm_zxing`, `cdp_analytics`.

---

## 14. Open items (not invented here)

- The verify domain: `[VERIFY-DOMAIN]`.
- The WhatsApp Business number and Meta app: `[WHATSAPP-NUMBER]`.
- The hosting budget: `[BUDGET]`.
- The vendor list and their equipment at the press: `[VENDORS]`.
- Whether an ACTIVATED (pack or ship) scan is wanted.
- Where the NineHawk banner asset came from, given the isolation rule in `CLAUDE.md`.
