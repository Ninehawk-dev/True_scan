# TrueScan: final system architecture

**Status:** final design (2026-12-15). Phases 0 and 1A are built (2026-12-15); everything after them is not. See the build notes just below, and the roadmap in §12.

**Build notes: what Phases 0 and 1A actually did**

Built and covered by tests (100 backend, 51 dashboard): fail-closed production boot, per-brand encryption and blind-index lookups, hash-chained audit log, database-backed rate limits, Mongo job queue and worker, request ids and a uniform error body, the batch-verify, texture and seed-aliasing fixes; vendor organisations, brand↔vendor engagements, vendor admin and operator roles, presses with approval, the job lifecycle (offer, accept, declare ranges, close and reconcile, unaccounted codes switched off), the QR on the label, TOTP MFA with step-up, and the dashboard screens for all of it.

Differences from the design above, and what is still open:

- **Codes stay in the `patterns` collection** with new fields, not a separate `codes` collection.
- **MFA is TOTP only.** Passkeys are deferred. There are no recovery codes: Godmode's "reset authenticator" is the recovery path. The setup screen shows the key as text and an `otpauth://` link, not a QR image.
- **Keys** are an environment master key wrapping per-brand data keys, not KMS. **Audit anchors** go to a local file on the worker, not an object-lock bucket. Both are interfaces, so the AWS versions drop in later.
- **Roles are fixed per organisation type**, from a permission catalogue in code. The custom role editor is deferred.
- **QR placement** is numeric fields plus an outline on the preview; drag-to-place is deferred.
- **Press "proof sheet" upload** is not built; a press carries a notes field.
- **A brand's alerts page does not list unaccounted codes yet.** The job carries `needs_attention` and the brand's job page shows it.
- **Not verified here:** a real DataMatrix print file (the native library is missing on the build machine), a phone scan of a printed QR, the Render worker, the Atlas indexes and the Docker build. `[VERIFY-DOMAIN]` is still undecided, so a QR can't be placed until `VERIFY_BASE_URL` is set.

**Evidence:** [research/architecture/TrueScan final system architecture.md](../research/architecture/TrueScan%20final%20system%20architecture.md) is the cited research report. It draws on the repo's own tests, comparable products, Indian rules, printing practice, security guidance and the team's near-linear codebases. Its raw notes are in [research/architecture/notes/](../research/architecture/notes/).

**Superseded draft:** [research/architecture/draft_architecture.md](../research/architecture/draft_architecture.md). §13 lists what changed from it.

**Placeholders:** facts nobody has given us are written as `[PLACEHOLDER]` and never invented. That covers the verify domain, WhatsApp number, budget, vendor list, label dimensions, retention periods, risk thresholds and any accuracy claim.

---

## 1. Design stance: trust the lifecycle before the pattern

What a customer is told comes from three things we fully control:

1. an **unguessable token** in the QR code;
2. a **per-code lifecycle** that every printing vendor must reconcile;
3. **risk rules that run at scan time** over the scan history.

The copy-detection pattern (CDP) photo check is an **advisory second layer**. It can lower confidence but it never raises it, and it never clears a flag.

The repo's own evidence for this:

| Finding | Where |
|---|---|
| A flatbed photocopy (Canon GM4000) scored AUTHENTIC at 79.5% and 92.8% | `research/notes/counterfeit_discrimination_research.md` |
| After the 5-phone recalibration the moiré margin is −0.013, so the classes overlap. Moiré carries 0.65 of the verdict weight | `algorithm/cdp_engine.py:85-88`, `:3270-3298` |
| The largest labelled set has 9 counterfeits. Even a perfect catch leaves a miss rate of up to about 30% | (rule of three) |
| The only model aimed at copies never reaches live scans: `judge()` drops the texture argument | `backend/published_model.py:34` |
| Every test used 7.5 mm. The dashboard defaults to 15 mm, which is untested | `backend/api/brand_api.py:365` |

Outside evidence agrees. Simple-metric CDPs can be cloned (Chaban et al., arXiv:2110.02176), and no vendor publishes audited error rates.

Until §12 track E produces a measured error rate, **TrueScan makes no copy-detection accuracy claim.**

The year-1 product is **accountable code issuance plus scan intelligence**. The most likely real-world leak is genuine codes leaving a print shop, not a clever copier. The reconciliation rule in §6 is what closes that.

---

## 2. Actors and permissions

### 2.1 Organisations and the engagement grant

Every principal belongs to an **organisation**, and each organisation has an `org_type`:

- `platform`: TrueScan staff
- `brand`
- `vendor`: a printing vendor, which may serve several brands
- `channel`: distributors and retailers (later)

A vendor can act on a brand's work only through an active **engagement grant**:

```
engagement { brand_id, vendor_id, scopes, valid_from, valid_to, revoked }
```

Each print job then carries both `brand_id` and `vendor_id`. This is RBAC scoped to an organisation, plus one relationship hop. A hand-written `authorize(principal, action, resource)` is enough, so no graph authorisation engine is needed.

```mermaid
flowchart LR
  P[Platform org<br/>TrueScan staff] -->|creates, approves| B[Brand org]
  P -->|onboards, approves presses| V[Vendor org]
  B == engagement grant ==> V
  B -->|work order| J[Print job<br/>brand_id + vendor_id + press profile]
  V --> J
  V --- ST[Print-check stations<br/>machine identities]
  B -. later .-> CH[Channel org<br/>distributor / retailer]
  CU[Consumer<br/>anonymous] -.verify.-> API[(Verify API)]
```

### 2.2 Role table

| Actor | Sign-in | Can do | Cannot do |
|---|---|---|---|
| **Platform super admin** (replaces hard-coded `godmode`) | DB-backed staff account. Passkey or hardware key. 15-minute idle timeout. Step-up for sensitive actions | Create brand and vendor orgs. Approve vendor onboarding and press profiles. Rotate keys. Read the platform audit log. Audited, time-boxed "view as brand" | Act without an audit entry. Read decrypted consumer PII without step-up |
| **Brand admin** | Passkey (TOTP as fallback) | Products and SKUs, including GTIN and pharma particulars. Code batches (step-up for bulk). Engagements. Jobs. Team and roles. Risk thresholds. Review queue. Recalls. Exports (step-up) | See another brand, or a vendor's other clients |
| **Brand member / viewer** | MFA recommended | Only the permissions granted (labels, scans, warranties, offers, or read-only), optionally scoped to a product line or batch | Manage team, keys, engagements or thresholds |
| **Vendor admin** | TOTP or passkey | See jobs from engaged brands. Accept jobs. Register presses and substrates, and run proof-sheet calibration. Download encrypted, expiring print files. Enrol stations. Manage operators. Declare printed, rejected, voided and unused **serial ranges**. Attest file deletion and plate destruction | See scans, consumer data, other vendors, or codes outside the job. Re-allocate codes |
| **Vendor operator** | App or station login only, no portal | Run QC scans. Record waste and defect ranges with reasons | Download print files. See other jobs |
| **Print-check station** | Machine principal. Ed25519 key enrolled by the vendor admin. Every request signed. Revocable in one click | Post check results for open jobs of its own vendor | Read anything. Post for another vendor or a closed job |
| **Distributor / retailer** (Phase 3) | Org user with MFA | Receipt or dispatch scans that set the ship-to region and, optionally, `ACTIVATED` | See other channels, analytics or code files |
| **Field inspector** (optional) | Brand-authorised user, inspector app | Scans that show full risk and CDP detail. Evidence capture into the brand's review queue | See other brands. Change code status directly |
| **Consumer** | Anonymous: a device cookie (web) or a hashed phone number (WhatsApp) | Verify. Report a suspect product. Claim a warranty or offer, with DPDP consent | Anything else |

### 2.3 Permission model

The following patterns are adopted from the near-linear reference as concepts, re-implemented in Python. None of its code is copied.

- **Permission catalogue fixed in code.** Keys such as `batch:create`, `printjob:accept`, `station:enrol`, `codes:export` and `audit:read`. Admins cannot invent keys.
- **Roles editable per org.** Each org type gets protected system roles seeded at creation. Grants can be direct or scoped to a product line, batch or job.
- **`can(principal, action, resource)`** denies by default, reads grants live, and supports condition functions. The engagement check is one such condition.
- **Membership status** (active, pending, rejected, removed) is kept separate from roles.
- **Gaps closed that the reference leaves open:**
  - a role can be assigned only to a member of that org;
  - the last admin of an org cannot be removed;
  - `/me` returns *scoped* permissions, so the UI is never more permissive than the server.

### 2.4 Sessions and MFA

- **Session tokens:** a 15-minute access token in an httpOnly, `SameSite=Lax`, same-origin cookie.
- **Refresh tokens:** rotated on every use and stored only as a hash. Reuse of an old one revokes the whole token family.
- **Devices:** each user can list their sessions and revoke them per device.
- **Kept from today:** scrypt password hashing (`backend/auth.py:35-53`), the dummy-hash compare that hides whether a username exists, and hashed session tokens.
- **Invites:** hashed tokens that expire after 7 days.
- **MFA:** passkeys (WebAuthn) for platform and brand admins. TOTP is acceptable for vendor admins at launch. No SMS or email one-time codes for admins (NIST SP 800-63B-4).
- **Step-up re-authentication** (within the last 5–15 minutes) for: bulk generation, exports, new engagements, key operations and impersonation.
- **The login limiter moves into MongoDB.** Today it lives in process memory (`backend/auth.py:173-185`).

---

## 3. Components

```mermaid
flowchart TB
  subgraph Clients
    BD[Brand dashboard<br/>React]
    VP[Vendor portal<br/>same app, vendor routes]
    VW[Verify web app<br/>React, /q/token]
    WA[WhatsApp user]
    PS[Station agent<br/>phone app or vendor PC]
  end
  subgraph Render
    API[FastAPI API<br/>2 stateless instances]
    WK[Worker<br/>same Docker image]
  end
  DB[(MongoDB Atlas, Mumbai<br/>replica set)]
  Q[(jobs collection<br/>Mongo queue)]
  KMS[Managed KMS<br/>per-brand data keys]
  OBJ[(Private object storage<br/>signed, expiring URLs)]
  WORM[(WORM store<br/>audit anchors)]
  META[Meta WhatsApp<br/>Cloud API]

  BD --> API
  VP --> API
  VW --> API
  WA --> META -->|signed webhook| API
  PS -->|Ed25519-signed batches| API
  API --> DB
  API --> Q --> WK
  API --> KMS
  WK --> DB
  WK --> OBJ
  WK --> META
  WK --> WORM
```

- **Kept:** FastAPI, the two React apps and MongoDB.
- **Added:**
  - **A worker** for the slow work: code generation, print PDFs, CDP photo checks, WhatsApp replies, audit export and anomaly roll-ups.
  - **The queue** is a Mongo `jobs` collection. It claims work with an atomic `find_one_and_update`, with a lease timeout, retries, a dead-letter state, idempotency keys and per-tenant concurrency caps. That is enough well past year-1 volume. Redis or SQS only becomes worth it past about 1,000 jobs a minute.
- **Production fails closed.** The silent fallback to a local JSON database (`backend/database.py:64-79`) is removed. If Mongo is down, the API says so.
- **Config:** the environment is validated at boot, every log line carries a request id, and all errors share one response shape.

---

## 4. Code identity and label

### 4.1 Token

- **96 random bits from a CSPRNG**, written as 20 uppercase Base32 characters.
- **No brand, batch or sequence prefix** inside the random part.
- An optional **128-bit (26-character)** mode where the label is large enough.
- At 96 bits, guessing a live code is infeasible even without rate limits. OWASP sets the floor at 64 bits; 96 bits also fits GS1's 20-character serial limit (AI 21) exactly.
- **No digital signature in the primary QR.** A 64-byte signature pushes the QR to version 5–6, which cannot be printed at a 12 mm size, and it proves only that a code was *issued*, not that the item is genuine. Signed offline codes are kept for larger formats such as shipping cases (Phase 3).

### 4.2 Two URL modes

| Mode | URL in the QR | For |
|---|---|---|
| **Opaque** (default) | `HTTPS://[VERIFY-DOMAIN]/Q/<TOKEN>` (uppercase, so it stays in the denser QR alphanumeric mode) | Every brand. Leaks nothing, needs no GS1 membership, smallest QR |
| **GS1 Digital Link** (Phase 3) | `https://[VERIFY-DOMAIN]/01/<GTIN-14>/10/<batch>/21/<token>` | Brands with GTINs. Ready for retail point-of-sale scanning (GS1 Sunrise 2027). The random token stays the serial, so the code is still unguessable |

**Pharma.** Under Schedule H2 (G.S.R. 823(E)), a QR must carry 8 particulars: unique product code, generic name, brand name, manufacturer, batch, mfg date, expiry date and licence number.
- The product record stores these fields and the resolver page shows them, so a TrueScan code can serve as the H2 carrier.
- The scheme expands on 1 July 2027 and again on 1 July 2028. Check the gazette for the exact data elements.
- DGFT iVEDA was withdrawn on 1 February 2025 and must not be sold as a feature.
- FSSAI has no product-label QR mandate, so for food and FMCG the QR is voluntary.

### 4.3 The printed label

```
┌───────────────────────────────────────────────┐
│  QR  ≥ 12 mm  →  HTTPS://[VERIFY-DOMAIN]/Q/…   │
│  SecureCode block: DataMatrix pair + CDP       │
│  "Genuine checks only open [VERIFY-DOMAIN]"    │
└───────────────────────────────────────────────┘
```

- **QR size: at least 12 mm, target 15–20 mm.** The final figure is `[PLACEHOLDER]` until a press test.
  - At 7.5 mm, a version-2 QR has modules of about 0.23 mm, below the 0.25 mm minimum.
  - At 12 mm they are about 0.36 mm.
- **CDP block size is fixed per press profile, after testing.**
  - 15 mm is the candidate. It is the only offered size that clears the team's rule of four printer dots per module at 300 DPI (`research/notes/data_matrix_analysis.md`).
  - It is still untested.
- **The SecureCode block stays as it is today.** Its random CDP seed is bound to the token in the database.
  - A photo check must decode a DataMatrix seed equal to the stored seed. This stops a real QR being paired with a copied pattern.
  - A future research item is aligning from the QR's own finder patterns, so the DataMatrix pair can eventually go.
- **Engine fixes this requires** (`algorithm/cdp_engine.py`):
  - move the hard-coded Feistel key (`:2386`) to a secret;
  - fix the `& 0xFFFFFFFF` aliasing (`:2521`), which makes 8 strings decode to the same seed;
  - add a unique index on `seed`.

### 4.4 The `codes` record

| Field | Form |
|---|---|
| `token_hash`, `token_hash_v` | `HMAC-SHA256(k_lookup, token)`. **Unique index**. The key is versioned so it can be rotated by writing both versions during the switch |
| `token_enc`, `seed_enc` | AES-256-GCM, encrypted under a **per-brand data key wrapped by KMS** and cached in memory |
| `engine_version`, `gen_params` | Generation parameters stored per code. The grating range changed on 2026-07-08, and the backend never passes `mod_depth_override`, so the reference must be regenerated with the parameters used at print time |
| `brand_id`, `product_id`, `job_id`, `serial`, `status`, `parent_id`, timestamps | Plain. `parent_id` reserves room for case and pallet aggregation later |

Existing `patterns` rows migrate into `codes` in Phase 1A.

---

## 5. Code lifecycle

```mermaid
stateDiagram-v2
  [*] --> GENERATED
  GENERATED --> ALLOCATED: work order, vendor, press profile, substrate
  ALLOCATED --> RELEASED: vendor accepted, encrypted file downloaded
  RELEASED --> PRINTED_OK: declared good range / passed print check
  RELEASED --> REJECTED: defect, wrong code, duplicate
  RELEASED --> VOIDED: setup waste, with destruction record
  RELEASED --> UNUSED_RETURNED: never printed, returned at close
  RELEASED --> UNACCOUNTED: gap at job close, auto-deactivated
  PRINTED_OK --> ACTIVATED: optional pack, ship or distributor scan
  PRINTED_OK --> IN_MARKET: first consumer scan
  ACTIVATED --> IN_MARKET
  IN_MARKET --> FLAGGED: risk rule
  FLAGGED --> BLOCKED: brand decision
  IN_MARKET --> RECALLED
```

- **Invariant at job close:** `allocated = printed_ok + rejected + voided + unused_returned + unaccounted`. Every code is in exactly one of those states.
- **No code is ever reissued.**
- **`UNACCOUNTED` codes are deactivated automatically** and raise an alert tied to the vendor.
- **A consumer scan of a `REJECTED`, `UNACCOUNTED` or `UNUSED_RETURNED` code** returns "could not verify, please contact [brand]" and is attributed to that job and vendor.
- **Phase 1 declarations are made by serial range** (per roll or sheet), not as a bare count. That makes per-code status real before any camera exists.
- **Transition rules are fixed in code.** Each names the permission and fields it requires, for example a waste reason and destruction record before `VOIDED`. Admins cannot edit them.
- **`ACTIVATED` is optional.** It is for brands that pre-print packaging before they assign a batch.
- **Recalls** use the existing `backend/api/recall_api.py`.
- **Live counts on both dashboards:** assigned, released, printed, rejected, voided, unused, unaccounted and pending. Serial and job numbers come from atomic `$inc` counters (`backend/database.py:124`, `reserve_ids`).

---

## 6. Vendor accountability

1. **Onboarding.**
   - The platform admin approves each vendor org.
   - The vendor registers every **press and substrate** and passes a **proof-sheet calibration** before approval.
   - CDP thresholds are calibrated per press profile.
2. **Engagement.** A brand grants a vendor access. Only then can jobs go to that vendor.
3. **Work order.** Each job is bound to one press profile. The vendor must **accept** it before files unlock.
4. **Print files.**
   - Encrypted, behind expiring signed links.
   - Watermarked with the job and serial range.
   - Every download logged (this already exists as `downloads[]` in `backend/api/print_api.py`).
5. **Close-out.**
   - The vendor declares printed, rejected, voided and unused ranges.
   - The vendor attests that **files were deleted and plates destroyed**.
   - Waste carries an itemised, witnessed destruction record.
6. **Scorecard.** The brand sees four signals per vendor:
   - consumer scans of codes released but never printed;
   - duplicates found at print check;
   - reconciliation gaps;
   - CDP failures clustered by job.
7. **Contracts.** The printer is responsible for codes printed outside tolerance. Exact terms are `[PLACEHOLDER]`. ISO 14298 certification is an optional "tier 1 vendor" badge, too heavy to demand of small converters.

```mermaid
sequenceDiagram
  participant BA as Brand admin
  participant API as TrueScan
  participant VA as Vendor admin
  participant OP as Operator / station
  BA->>API: create batch + work order (press profile)
  API->>VA: job offered (engagement checked)
  VA->>API: accept
  API->>VA: encrypted print file (signed URL, watermarked)
  OP->>API: QC scans / check results (signed)
  VA->>API: declare ranges + deletion attestation
  API->>API: reconcile → UNACCOUNTED auto-deactivated
  API->>BA: live counts, gaps, vendor scorecard
```

---

## 7. Consumer verification

### 7.1 Two levels

| Level | How | Proves |
|---|---|---|
| **1. Instant** | Any phone camera opens `[VERIFY-DOMAIN]/q/<token>`. The server checks the token hash, lifecycle state and scan history | The code is registered, printed and accounted for, plus its scan history |
| **2. Photo check** | "Check the print" opens photo capture. The worker runs the CDP engine with the existing capture gates (`assess_capture_quality`, `algorithm/cdp_engine.py:2172`; DataMatrix at least 200 px wide) and requires the decoded seed to equal the token's stored seed | Rules out screen photos, mismatched patterns and phone-photo reprints. **Not** copy resistance until track E passes |

A plain QR can be copied exactly, so the first scan of a clone looks the same as the first genuine scan. Level 1 therefore **states facts** ("registered to [product], first check") rather than "Genuine".

### 7.2 Verdict rules

The rules are asymmetric: the photo check can make the answer weaker, never stronger.

| Level 1 state | Photo check not run | Photo check passes | Photo check fails or can't decide |
|---|---|---|---|
| Registered, printed, clean history | "Registered to [product], first check" | Same, plus "print check passed" | "We could not confirm the print. Please contact [brand]." Raises risk and goes to the review queue |
| Scanned before or flagged | "Scanned N times, first on [date] in [city]" (calm wording) | **Unchanged**: a passed photo check never clears a flag | Same, plus a prompt to report |
| Unknown, unaccounted or rejected | "Could not verify". **Never "counterfeit"** | Not offered | Not offered |
| Recalled | Recall notice | Recall notice | Recall notice |

### 7.3 Scan record and risk rules

**Every scan writes a record:**
- token hash, channel (web or whatsapp), time;
- hashed IP, coarse location from IP, GPS only with consent, device cookie;
- user agent, result, and the risk reasons that fired.

**Unknown and undecodable scans are logged too.** Today the 422 path drops them (`backend/app.py:1019-1025`).

**Rules run at scan time.** They replace the read-time `compute_alerts` (`backend/api/brand_api.py:102`):

| Rule | Signal |
|---|---|
| Unknown token, or not `PRINTED_OK` | Fake, or a leak from the print shop |
| Too many distinct devices or numbers on one token | Cloned code |
| Impossible travel (today: 100 km in 6 h) | Cloned code |
| Scan outside the batch's intended market (where ship-to data exists) | Diversion to the grey market |
| Bulk harvesting: one device or IP scanning many codes | Code harvesting |
| Missing-scan regions | Distributor diversion |
| Recalled batch | Recall |

- Thresholds are set per brand. Defaults are `[PLACEHOLDER]`.
- Outcomes are `ok`, `warn` or `suspect`, and feed a **brand review queue**.
- Every rule hit is logged as future training data.
- IP location is treated as a soft signal.

### 7.4 Abuse controls on the public endpoint

- **Rate limits** per IP, device, token and tenant, kept in a Mongo TTL collection so they hold across instances. Over the limit, the API returns 429 with `Retry-After`.
- **Cloudflare Turnstile** only when risk is elevated. It is validated server-side, with our own replay tracking.
- Known and unknown codes take the same response time, so timing reveals nothing.
- **The verify page connects as a separate database user** that can only read codes and insert scans.
- **Verify domain rules:**
  - short, owned, HTTPS with HSTS, never shortened;
  - **never asks for a login, OTP, card or UPI**, the main defence against QR phishing and stickers placed over a real code.

### 7.5 WhatsApp (second channel)

- **The QR still points at the web.** The verify page offers "Verify on WhatsApp", a link to `wa.me/[WHATSAPP-NUMBER]?text=VERIFY%20<token>`, and the user presses send. That opens a 24-hour window for free-form replies.
- **Webhooks:** answer Meta's verify-token handshake, check `X-Hub-Signature-256` with a constant-time comparison, and queue the scan for the worker.
- **Photos:** inbound media download links expire after 5 minutes, so the worker fetches them at once. Images are up to 5 MB.
- **Photo check over WhatsApp stays experimental** until a test shows WhatsApp keeps enough detail.
- **Privacy:** the first reply carries the DPDP notice. Phone numbers are stored only as HMAC hashes. A Meta Verified badge helps people spot fake bots.
- **Billing:**
  - per message;
  - from 1 October 2026, 1,000 free service messages a month per number;
  - **INR billing is required by 31 December 2026**;
  - India rates are about ₹0.115 for service and utility messages (third-party figure, plus GST).
  - Volume is `[PLACEHOLDER]`.

```mermaid
sequenceDiagram
  participant C as Customer
  participant W as Verify web
  participant M as Meta Cloud API
  participant A as API
  participant K as Worker
  C->>W: camera opens /q/<token>
  W->>A: Level 1 lookup
  A-->>W: facts + risk result
  C->>M: (optional) "VERIFY <token>" or photo
  M->>A: signed webhook
  A->>K: queue scan
  K->>M: reply (Level 1; Level 2 only behind a flag)
```

---

## 8. Phase 2: print check

The print check confirms that a print is decodable and matches its reference. **It does not test copy resistance**, and the product must not say it does.

- **One API serves every hardware option:** `POST /api/print-check/jobs/{id}/results`.
  - Stations post Ed25519-signed batches.
  - Each result carries the decoded token, the QR grade for each parameter, DataMatrix decode effort, the CDP reference-match score, an optional sample image, the station id and a timestamp.
  - The server returns a **rejection for each failing item** instead of failing the whole batch.
  - Requests are **idempotent**, so an offline buffer can replay safely.
- **Server-side data checks:**
  - **wrong code**: the token is not allocated to this job;
  - **duplicate print**: the token has already been seen.
- **Quality is graded as *validation*, not ISO *verification*.** A true verifier is an ISO/IEC 15426-2 instrument. We use OpenCV measures modelled on ISO/IEC 15415:
  - hard reject below 1.5, warn between 1.5 and 2.5;
  - **store every parameter**, so we can trend unused error correction, fixed-pattern damage and print growth and catch a failing nozzle early.
- **CDP quality** has its own score: NCC against the regenerated reference, plus the per-block delta maps in `algorithm/cdp_analytics.py`. That score also becomes the per-print baseline for later consumer scans.
- **Station requirements:**
  - the DataMatrix must be at least 200 px wide in the image;
  - the colour DataMatrix modules must still binarise on the station's sensor, which matters most for mono cameras.

| Tier | Who | How | Gap it leaves |
|---|---|---|---|
| **A** (launch, all vendors) | Every approved vendor | Phone or handheld app. 100% readback where the press has a reader, otherwise first-off, last-off and a sample per roll | Isolated defects outside the sample. Covered by reconciliation: anything unaccounted is deactivated |
| **B** (audit) | Periodic, on samples | Handheld ISO 15426-2 verifier | Not 100% coverage |
| **C** (high-value or equipped vendors) | Inline camera on the press | 100% inspection with reject marking | Hardware cost |

The choice between inline and handheld waits for a Tier A pilot that **measures** generation, verification and scan timings. The repo has never measured them.

---

## 9. Security

- **Secrets** live in the environment or a secret store, validated at boot. None in `config.py`, `render.yaml` or source, and that includes the Feistel key.
- **Keys:**
  - A managed KMS holds them. Its root keys sit in FIPS 140-3 Level 3 HSMs, so we don't need our own HSM until a contract demands one.
  - The master key rotates yearly. Data keys are re-wrapped, not data re-encrypted. The blind-index key is versioned.
- **Encryption:**
  - The **code lookup uses the HMAC blind index**, not MongoDB Queryable Encryption, because Queryable Encryption can't enforce unique indexes or use TTL.
  - **Consumer PII** (warranty name, email, phone) uses explicit client-side field-level encryption.
- **Tenant isolation** is enforced in code, since MongoDB has no row-level security.
  - Every query goes through a repository layer that injects `tenant_id` from the verified session and fails closed if it is missing.
  - Cross-tenant negative tests run through the real connection path.
- **Audit log:**
  - An insert-only collection, written by a database role that can only insert.
  - Hash-chained: `hash = SHA-256(prev_hash ‖ event)`.
  - Records actor, org, role, action key (from the permission catalogue), target, before and after values, IP and request id.
  - **Every hour the latest hash is exported to WORM storage** (S3 Object Lock, Compliance mode), so even an admin compromise can't rewrite history.
- **Media:**
  - Scan and check photos and print PDFs are kept in private storage, served through signed, expiring URLs.
  - Photos have their EXIF metadata stripped.
  - Today's public Cloudinary URLs go away.
- **Webhooks:** incoming ones are signature-checked. Outgoing ones are HMAC-signed with a timestamp window and fail closed in production.

## 10. Privacy (DPDP Act and Rules 2025)

Most duties apply from about **May 2027**.

- **Who controls the data:** the brand is most likely the Data Fiduciary and TrueScan its processor, so each brand needs a processing contract. If TrueScan ever builds consumer profiles across brands, it becomes a fiduciary itself.
- **Consent:** an itemised notice, and withdrawing consent is as easy as giving it.
- **Location:** coarse by default. GPS only with a stated purpose.
- **Retention:** photos are kept for `[PLACEHOLDER]` days. Security logs are kept at least 1 year.
- **Breaches:** notify the affected users without delay and report to the Data Protection Board **within 72 hours**. The runbook must exist before launch.
- **Grievances:** resolved within 90 days.

## 11. Scale and hosting (about 1 lakh codes a month)

- **Volume:** about 3,300 codes a day and low millions of scans a year. That is small for MongoDB, and the risk rules can run inline.
- **Indexes:**
  - `(token_hash, ts)`
  - 2dsphere on scan location
  - `brand_id`, `job_id`
  - unique `token_hash` and `seed`
  - `accounts.username`, `sessions.token_hash`
  - TTL on sessions and rate limits
- **Starting shape:**
  - two stateless FastAPI web instances and one worker on Render, built from the same image;
  - a MongoDB Atlas replica set in Mumbai;
  - tier and budget are `[BUDGET]`.
- **Live job counts:** polling, or server-sent events fed by change streams.
- **Deploys:** only from a protected branch, with automatic rollback if the health check fails.

---

## 12. Roadmap

| Phase | Contents | Exit criterion |
|---|---|---|
| **0. Foundations** | Secrets out of code, Feistel key into KMS. Fail-closed DB. Indexes. Mongo queue and worker. Crypto helper and blind index. Audit log with WORM anchor. Rate limits in Mongo. Fix batch verify and the texture argument in `published_model.judge`. Request ids and error envelope | Cross-tenant negative tests pass. No plaintext secrets in the repo |
| **E. CDP evidence** (parallel, ongoing) | A labelled set of tens of physical labels per class across several phones. Photocopier, high-DPI scan-and-reprint and the planned TC-21–24 attacks. Decide on capture-resolution scoring and re-fit. Version the engine constants. Test 15 mm on target presses. A learned classifier as a candidate | A leave-one-item-out error rate with confidence bounds, documented in ISO 22383 style. **No copy-detection claim before this** |
| **1A. Codes, lifecycle, vendor portal** | `codes` collection (token, encryption, `engine_version`). QR on the artwork. Org types, permission catalogue, engagements. Vendor admin and operator. Press registration and calibration. Accept, download, range declarations, reconciliation, auto-deactivation. Live counts. Passkey and TOTP MFA | One real job reconciles end to end with zero unexplained codes |
| **1B. Web verify and risk engine** | `/q/<token>` Level 1. Full scan records, including unknown and undecodable scans. Inline rules and review queue. Level 2 on the worker, under the asymmetric verdict rule. DPDP notice and retention | Brand sees flagged scans within the same request cycle |
| **1C. WhatsApp** | Meta app on `[WHATSAPP-NUMBER]` with INR billing. Signed webhooks. Level 1 by text. Photo check behind a flag | Level 1 matches the web answer. Photo check only after fidelity tests pass |
| **2A. Print check, Tier A** | Print-check API. Station enrolment and signed requests. Phone or handheld agent with offline buffer. Validation grades. CDP baseline. Timings measured | Measured throughput, ready for the inline-versus-handheld decision |
| **2B. Tiers B and C** | Verifier audit records. Inline camera integration for vendors who choose it | Tier C vendors' printed counts are measured, not declared |
| **3. Later** | Distributor, retailer and inspector apps with geo-fencing. GS1 Digital Link mode. Pharma H2 resolver. Learned anomaly scoring. Signed offline codes on cases | Driven by brand demand |

**Calendar anchors:**

| Date | What it means for us |
|---|---|
| 31 Dec 2026 | WhatsApp India accounts must bill in INR |
| ~May 2027 | DPDP duties apply |
| 1 Jul 2027 and 1 Jul 2028 | Schedule H2 expands |
| End of 2027 | GS1 Sunrise 2027 target for 2D codes at point of sale |

---

## 13. What changed from the draft

| Area | Draft | Final |
|---|---|---|
| Stance | Lifecycle first, CDP second | Confirmed and hardened. The CDP never upgrades a verdict, and Level 1 states facts, not "Genuine" |
| Label | Size not specified | QR at least 12 mm. CDP size fixed per press after testing |
| Code modes | Opaque only | Plus GS1 Digital Link mode and pharma H2 particulars |
| Engine metadata | Not addressed | `engine_version` and generation parameters stored per code |
| Lifecycle | No state for unused codes; a gap only raises an alert | `UNUSED_RETURNED` and `UNACCOUNTED` states. Auto-deactivation. Never reissue. Declarations by serial range |
| Vendor | Accept, download, declare | Press registration and calibration, press-bound jobs, deletion attestation, witnessed waste, scorecard |
| Brand–vendor link | The job was the only link | An engagement grant comes first |
| Roles | Six actors | Adds distributor, retailer, field inspector and brand viewer. Operator becomes app-only. Permission catalogue in code |
| MFA | TOTP for everyone | Passkeys for platform and brand admins. TOTP for vendors. Step-up for sensitive actions |
| Station auth | "Device key" | Ed25519-signed requests with nonce and timestamp |
| Encryption | Per-record data key | Per-brand data key in KMS. Queryable Encryption rejected for lookup. Versioned blind index |
| Audit | Hash-chained | Plus an insert-only database role and an hourly WORM anchor |
| Risk rules | 5 | Adds geo-fence, harvesting, missing-scan regions, per-brand thresholds and a review queue |
| WhatsApp | Photo check through the bot | Photo check experimental. INR billing, DPDP notice, Meta Verified |
| Print check | "Approximation of ISO 15415" | Relabelled validation. Grade bands. Trends per parameter. Three hardware tiers |
| Roadmap | 0 → 1A → 1B → 1C → 2 | Adds the CDP evidence track E as a gate, and exit criteria for every phase |

## 14. Files the implementation will touch

- **Backend**
  - `backend/auth.py`: orgs, the catalogue, MFA, the DB-backed limiter, station keys.
  - `backend/database.py`: indexes, fail-closed behaviour, the queue.
  - `backend/api/print_api.py`: lifecycle, engagements, vendor endpoints.
  - `backend/app.py`: `/api/verify` and scan logging.
  - `backend/artwork.py`: the QR on the label.
  - `backend/published_model.py:34`: the texture argument.
- **Engine:** `algorithm/cdp_engine.py`, for the Feistel key, the aliasing fix and `engine_version`.
- **New backend modules:**
  - `backend/crypto.py`, `backend/worker.py`, `backend/audit.py`, `backend/authz.py`
  - `backend/api/codes_api.py`, `scan_api.py`, `whatsapp_api.py`, `printcheck_api.py`
- **Frontend**
  - `frontend/dashboard`: vendor screens (accept, declare, calibrate, stations), brand jobs with live counts and reconciliation, the review queue, team and roles.
  - `frontend/webapp`: the `/q/:token` route.
- **Reuse, don't rewrite**
  - `brand_scope()` (`backend/api/brand_api.py:25`)
  - `clean_location` (`:85`)
  - the logic of `compute_alerts` (`:102`)
  - `reserve_ids` (`backend/database.py:124`)
  - the `recall_events` pattern
  - `assess_capture_quality`, `decode_dm_zxing`
  - `cdp_analytics`

## 15. Open inputs

- `[VERIFY-DOMAIN]`
- `[WHATSAPP-NUMBER]`
- `[BUDGET]`
- `[VENDORS]`, with their presses
- final label dimensions
- photo retention days
- default risk thresholds
- vendor contract terms
- whether brands want the `ACTIVATED` step

**Three questions to answer by measurement, not design:**

1. Does a 15 mm CDP printed on 300–600 dpi Indian coders separate originals from copies?
2. Does a photo sent over WhatsApp keep enough detail to score?
3. How long does a print-check scan take on real station hardware?
