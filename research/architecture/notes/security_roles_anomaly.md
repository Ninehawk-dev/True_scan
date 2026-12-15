# Security architecture, multi-tenant roles and scan-anomaly detection for TrueScan (as of Dec 2026)

Context assumed throughout: multi-tenant SaaS on FastAPI + MongoDB Atlas; ~1 lakh (100,000) codes/month in year 1 (~1.2M/year); tenants = brands, printing vendors (serving several brands), optional distributors/retailers, anonymous consumers; small team. Research budget was limited (~20 tool calls), so several sub-questions are marked as gaps rather than filled from memory.

---

## 1. Code identifiers: entropy, random vs signed codes, QR size at 7.5–15 mm

### Takeaway
Use a CSPRNG-generated identifier of at least 80 bits and ideally 96–128 bits. OWASP's floor is 64 bits for session IDs and 128 bits for self-generated tokens. Product codes are long-lived and can be guessed offline against a public endpoint, so they should sit above the session floor. Keep the online random-token lookup as the source of truth. A signed payload (Ed25519 / ECDSA-P256, as in EU DCC) adds 64+ bytes. That pushes the QR to a higher version, which is hard to scan at 7.5–15 mm, so a signature-in-QR is better treated as an optional offline mode than as the default.

### Cited Findings
- OWASP: "Session identifiers must have at least 64 bits of entropy to prevent brute-force session guessing attacks"; for self-generated IDs, "use a cryptographically secure pseudorandom number generator (CSPRNG) with a size of at least 128 bits"; server-side token storage guidance says "at least 128 bits of entropy" and "prefer 160 bits or more." — [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- OWASP's worked example: at 64 bits, an attacker making 10,000 guesses/s against 100,000 valid sessions would need ~585 years. Fixed or predictable portions reduce effective entropy (e.g. half of a 16-hex-char ID fixed leaves only 32 bits). — [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- EU DCC / WHO hcert signed-QR design: payload is CBOR with a COSE signature (a CWT, RFC 8392). The primary algorithm is ECDSA P-256 + SHA-256 (ES256), with RSASSA-PSS 2048 as secondary. The payload is zlib-compressed, Base45-encoded, prefixed "HC1:", and put in a QR (ISO/IEC 18004:2015) with error-correction level Q (~25%) recommended. Maintenance passed to WHO on 1 Jan 2024. — [hcert spec (GitHub)](https://github.com/ehn-dcc-development/hcert-spec/blob/53f7a2626f8b6853c04ef246954ca8b3b32af617/hcert_spec.md); [WHO SMART Trust hcert spec](https://smart.who.int/trust/v1.4.0/hcert_spec.html); [Commission Implementing Decision (EU) 2021/1073](https://eur-lex.europa.eu/eli/dec_impl/2021/1073/oj/eng)
- AWS KMS asymmetric keys support signing with ECC curves NIST P256, P384, P521, secp256k1 and **Ed25519**, plus ML-DSA (post-quantum). "The private key never leaves AWS KMS unencrypted." — [AWS KMS cryptography essentials](https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html)
- QR minimum module size: commonly cited as 0.25 mm (attributed to ISO 18004). The smallest QR is Version 1 (21×21 modules), and a four-module quiet zone is required. — [Scanova](https://scanova.io/blog/minimum-qr-code-size/); [Keyence](https://www.keyence.com/resources/types-of-2d-codes_689112002.jsp)
- Practical guidance puts reliable consumer scanning at ~2×2 cm. 1×1 cm is printable but "often unreliable." Deloitte says 1×1 cm works on modern autofocus phones and reports test scans as small as 4×4 mm (a best case). A ~10:1 scan-distance-to-size ratio is the common rule of thumb. — [Bitly](https://bitly.com/blog/minimum-size-for-qr-code/); [qr.io](https://qr.io/blog/?p=3432); [Deloitte](https://qr.deloitte.com/help/en/article/what-is-the-minimum-size-of-a-qr-code)

### Inferences
- **Sizing the entropy (my arithmetic):** Over 5 years TrueScan might hold ~6M live codes (≈2^22.5). At 64 bits, one random guess hits a valid code with probability ≈ 6e6 / 1.8e19 ≈ 3e-13. An unthrottled attacker at OWASP's 10k guesses/s for a year (≈3.2e11 guesses) expects ~0.1 hits. That is not negligible for a public, enumerable endpoint, and codes are not rotated like sessions. At 96 bits the expected hits fall to ~1e-11, and at 128 bits they are effectively zero. **Recommendation:** 96–128 random bits from `secrets.token_bytes`, with no embedded sequential, brand or batch prefix inside the random part. Brand or batch data goes in the database row, not the token. Rate limiting (section 6) is a second layer, not a substitute.
- **Encoding for small QR:** Use uppercase Crockford/RFC-4648 Base32 so the whole URL fits QR *alphanumeric* mode (0–9, A–Z, a few symbols), which is denser than byte mode. 96 bits is ~20 Base32 characters and 128 bits is 26. A URL like `HTTPS://TS.XX/` plus 20–26 characters is ~35–40 alphanumeric characters. From memory of the ISO 18004 capacity table, that fits Version 2–3 at EC level L/M. **Not verified in this session.**
- **Module arithmetic (mine):** Version 2 = 25 modules plus 8 quiet-zone modules = 33. At 12 mm that gives ~0.36 mm/module, which is workable. At 7.5 mm it gives ~0.23 mm, below the 0.25 mm floor. A 64-byte Ed25519/ECDSA signature adds ~103 Base32 characters, pushing toward Version 5–6 (37–41 modules), ≈0.24–0.27 mm/module even at 12 mm. That is at or below the floor. **Conclusion:** at 7.5–15 mm, a signed payload is not practical in the primary consumer QR. Keep signed or offline payloads for larger formats (cases, pallets) or a secondary code.
- **Random token vs HMAC/signature:** Random tokens need an online lookup but are short, revocable and carry no key-compromise blast radius. HMAC-derived codes (code = HMAC(k, serial)) let you regenerate codes without storing them, but compromise of k compromises every code, so the key must live in KMS. Signatures (Ed25519 in KMS) allow offline verification by third parties and distributors, but signatures can be copied verbatim: a signature proves a code was *issued*, not that the physical item is genuine. Clone detection therefore still needs online scan telemetry (section 5) and TrueScan's CDP/physical layer.

### Gaps
- I did not fetch the ISO/IEC 18004 capacity table or an official DataMatrix (ISO/IEC 16022) size table. The repo's `algorithm/` uses DataMatrix seed codes, and DataMatrix is often denser than QR at very small sizes. Someone should verify against the standard.
- I did not find a citable vendor (Scantrust, Kezzler) statement of the bit-length of their serials.
- I did not confirm the COSE signature byte encoding size used by hcert (raw r||s for ES256 is 64 bytes by definition of P-256, but this was not confirmed in the spec text fetched).

---

## 2. Encryption at rest: MongoDB CSFLE / Queryable Encryption, envelope encryption, blind indexes, rotation, HSM

### Takeaway
Rely on Atlas's default at-rest encryption, plus application-level envelope encryption (or CSFLE) for the few genuinely sensitive fields (brand secrets, PII, signing seeds). Do not encrypt the code-lookup field with Queryable Encryption: QE cannot enforce unique indexes and adds operational constraints. Use an HMAC blind index (key in KMS) for code lookups instead. A managed KMS such as AWS KMS, whose root keys sit in FIPS 140-3 Level 3 HSMs, removes the need for a dedicated HSM at startup scale.

### Cited Findings
- Queryable Encryption supports "equality, range, prefix, suffix, and substring queries"; fields are encrypted client-side and stored as "fully randomized encrypted data"; "Data is decrypted only on the client-side." It has automatic and explicit modes. — [MongoDB QE intro](https://www.mongodb.com/docs/manual/core/queryable-encryption/)
- QE requires MongoDB Server 7.0+ on a replica set or sharded cluster, not a standalone instance. Atlas 7.0+ supports automatic and explicit QE. Enterprise Advanced 7.0+ supports both. **Community Edition supports explicit only.** CSFLE: all supported Atlas versions; Enterprise and Community 4.2+ (Community explicit only). QE "is compatible with MongoDB Atlas but not MongoDB Search." PyMongo needs ≥4.4 + pymongocrypt ≥1.6 for QE. Automatic encryption needs a query-analysis component (crypt_shared/mongocryptd). — [MongoDB QE/CSFLE Compatibility](https://www.mongodb.com/docs/manual/core/queryable-encryption/reference/compatibility/)
- QE limitations:
  - **Unique indexes can't guarantee uniqueness** on encrypted fields, and TTL indexes are not supported.
  - Views, time-series and capped collections are not supported.
  - It works on new collections only, with no migration of existing collections, and QE and CSFLE can't be mixed on one collection.
  - Secondary reads are not supported.
  - Encrypted fields can't be shard keys, and `_id` can't be encrypted.
  - A field's query type is immutable once set.
  - Metadata collections must be compacted manually once they exceed 1 GB.
  - Some diagnostics and slow-query logs are redacted, so a third-party APM is needed.
  - Security caveat: QE "defends against data exfiltration, not against adversaries with persistent access", and range queries leak more when query transcripts are also obtained.
  — [MongoDB QE Limitations](https://www.mongodb.com/docs/manual/core/queryable-encryption/reference/limitations/)
- CSFLE has a Key Rotation API (data keys re-wrapped under a new CMK); PyMongo needs pymongocrypt ≥1.3.1 for it. — [MongoDB Compatibility page](https://www.mongodb.com/docs/manual/core/queryable-encryption/reference/compatibility/)
- Envelope encryption: "encrypting plaintext data with a data key, and then encrypting the data key under another key". The encrypted data key can be stored alongside the data. Rotating or re-encrypting only the data keys avoids re-encrypting bulk data. AWS KMS root keys "never leave the AWS KMS FIPS 140-3 Security Level 3 validated hardware security modules unencrypted". KMS offers GenerateDataKey, ReEncrypt, GenerateMac/VerifyMac (HMAC keys) and Sign/Verify. Symmetric operations use AES-256-GCM. KMS enforces per-second request quotas. — [AWS KMS cryptography essentials](https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html)
- OWASP multi-tenant guidance: "Generate unique encryption keys per tenant where required"; shared managed keys with enforced access context may suffice; don't delete a tenant's key until all encrypted copies, including backups, are past retention. — [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)

### Inferences
- **Code lookup design:** Store `code_hash = HMAC-SHA256(k_lookup, code)` in a plaintext field with a **unique index**, and never store the raw code. Generate k_lookup once, keep it wrapped by KMS, and load it into process memory at startup, so there is no KMS call per scan: at 1 lakh codes/month KMS quotas are irrelevant, but latency matters. This gives O(1) lookups and uniqueness. A DB dump alone does not reveal codes. QE cannot provide this because unique indexes are not supported on QE fields.
- **Where QE/CSFLE fits:** It fits consumer PII (phone or email for warranty or rewards) and per-brand secrets. Explicit CSFLE via PyMongo works on any Atlas tier and on Community. QE is reasonable for a new PII collection if equality or range search on encrypted values is needed.
- **Rotation (my recommendation, aligned to the envelope model):** Enable annual automatic rotation of the KMS CMK. Rotate data-encryption keys by re-wrapping (ReEncrypt or the CSFLE rewrap API) rather than re-encrypting data. Version the blind-index key (`code_hash_v`) so a rotation can dual-write and backfill. Rotating the signing key, if signatures are used, means publishing a key ID in the payload, as hcert does with `kid`.
- **HSM:** A dedicated HSM (CloudHSM or Luna) is generally only needed for a contractual or regulatory requirement such as single-tenant FIPS Level 3 custody, customer-held keys, or payments. Managed KMS already uses FIPS 140-3 L3 HSMs underneath. For TrueScan year 1, KMS (AWS or GCP) or Vault Transit is sufficient. This judgment is mine and is not a quoted standard.

### Gaps
- I did not fetch the Atlas docs on which cluster tiers (M0/Flex vs M10+) support Customer Key Management / BYOK for at-rest encryption, or whether QE has any Atlas tier restriction. The compatibility page lists only "MongoDB Atlas 7.0".
- I did not confirm whether prefix/suffix/substring QE queries are GA or still preview in MongoDB 8.2+. The intro page lists them without a status label.
- I did not fetch GCP Cloud KMS, HashiCorp Vault Transit, or NIST SP 800-57 cryptoperiod guidance. AWS automatic-rotation period options were not in the page fetched.
- I found no public figure for QE storage overhead per encrypted field (only the 1 GB compaction trigger).

---

## 3. Multi-tenant authorization: RBAC vs ABAC vs ReBAC, Mongo isolation, MFA/step-up, machine identities

### Takeaway
TrueScan's model is "RBAC scoped to an organisation, plus one relationship": vendors serve many brands, so each grant is a vendor–brand relationship. That fits either a small in-house policy layer or Cerbos (stateless policy-as-code over attributes you pass in). OpenFGA (Zanzibar ReBAC) is worth adopting only if delegation chains grow, e.g. brand → vendor → sub-vendor → station, or distributor → retailer hierarchies. In MongoDB, use a pooled model with a mandatory server-derived `tenant_id` filter that fails closed, plus cross-tenant negative tests. Require phishing-resistant MFA (passkeys/WebAuthn) for super-admin and brand-admin.

### Cited Findings
- OpenFGA is a Zanzibar-style relationship engine whose checks walk a graph of stored tuples. Cerbos is policy-as-code that decides from attributes supplied per request (tenant, ownership, state) in CEL conditions. Cerbos does not reproduce deep relationship traversal. The app still loads tenant and ownership data before calling the PDP. (Vendor framing.) — [Cerbos vs OpenFGA](https://www.cerbos.dev/cerbos-vs-openfga)
- An independent comparison recommends OpenFGA when permissions are relationships, and Cerbos when decisions hinge on attributes and context, since Cerbos avoids maintaining a relationship store. — [Start with Identity: OpenFGA vs Cerbos](https://startwithidentity.com/compare/openfga-vs-cerbos/)
- Oso's competing comparison argues Cerbos lacks native multi-tenant support (a vendor claim, conflicting with Cerbos's own). — [Oso: Cerbos alternatives](https://www-webflow.osohq.com/learn/cerbos-alternatives-for-authorization)
- Neither OpenFGA nor Cerbos handles authentication; identity must be established elsewhere. — [WorkOS: Cerbos vs WorkOS](https://workos.com/blog/cerbos-vs-workos-authorization-enterprise-authentication)
- OWASP multi-tenant isolation rules:
  - Establish tenant context early in middleware and re-establish it per transaction.
  - "Fail closed if the tenant context is missing or invalid; do not fall back to an unscoped query."
  - "Treat client-supplied tenant identifiers as selectors only"; bind tenant to verified identity and confirm current membership.
  - ORM filtering is "defense in depth only."
  - Test isolation "through the same role, connection path, and pooling mode used by the application."
  - Monitor denied cross-tenant attempts.
  - Isolation options range from separate DBs (strongest, costliest) to shared tables with row-level policies to hybrid.
  — [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)
- NIST SP 800-63B-4 (supersedes 800-63B):
  - AAL2 needs two distinct factors, and "Verifiers SHALL offer at least one phishing-resistant authentication option at AAL2."
  - AAL3 "requires the use of a cryptographic authenticator with a non-exportable private key", with phishing resistance required.
  - Reauthentication: AAL2 overall ≤24 h (SHOULD) and inactivity ≤1 h; AAL3 overall ≤12 h (SHALL) and inactivity ≤15 min (SHOULD).
  - PSTN (SMS/voice) out-of-band is "restricted", and "Email SHALL NOT be used for out-of-band authentication."
  — [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html)

### Inferences
- **Role model (proposal):**
  - `platform:superadmin` (TrueScan staff, AAL3-like: passkey/hardware key, 15-min idle).
  - `brand:{id}:admin|member|viewer`.
  - `vendor:{id}:admin|operator`.
  - `station:{id}` (machine identity, belongs to a vendor).
  - `distributor:{id}:user` and `retailer:{id}:user`.
  - Consumer: anonymous.

  Use a relationship collection `grants {vendor_id, brand_id, scopes[], valid_from, valid_to, revoked}`. A vendor operator may act on brand X only if an active grant exists, and every print job or batch carries `brand_id` and `vendor_id`. This is ReBAC with one hop, which a hand-written `authorize(principal, action, resource)` function or Cerbos derived roles can express. OpenFGA becomes worthwhile at 3+ hops or with user-defined sharing.
- **Mongo isolation:** Use a pooled, shared-collections model with `tenant_id` (brand) on every document and compound indexes prefixed by `tenant_id`. Route all queries through a repository layer that injects `tenant_id` from the JWT or session and raises if it is absent. Use separate Atlas DB users and roles for the public verify service (read-only on codes, insert-only on scans) and the admin API. MongoDB has no Postgres-style RLS, so the repository layer plus tests are the main control. Optionally move a large brand to its own database later (the "hybrid" option).
- **Step-up:** Require re-authentication with a passkey within the last ~5–15 min for destructive or high-value actions: key export or rotation, bulk code generation or revocation, adding a vendor grant, changing payout or webhook URLs, and super-admin impersonation. Log every step-up.
- **Stations/devices:** Issue each station a per-device credential: either an Ed25519 keypair (enrolled once by a vendor admin; requests signed over method + path + body-hash + timestamp + nonce, ±5 min skew, nonce cache) or mTLS client certificates. Scope each credential to `vendor_id`, allowed brands and allowed endpoints. Use short-lived access tokens obtained with that credential, and one-click revocation. HMAC-shared API keys are acceptable for server-to-server brand integrations if stored hashed and shown once.

### Gaps
- I did not fetch OWASP ASVS 5.0 chapters (V6 authentication, V8 authorization) or OWASP API Security Top 10 (BOLA) pages directly. The device-auth and step-up recommendations above are my synthesis, not quoted guidance.
- I found no 2026 head-to-head benchmark of OpenFGA, Cerbos and Oso. All comparison material found is vendor or analyst-authored.
- I did not confirm Render's (current host per `render.yaml`) support for mTLS termination with client certs. That needs checking before choosing mTLS over signed requests.

---

## 4. Audit logging: tamper-evident, append-only

### Takeaway
Write audit events to an append-only Mongo collection (insert-only DB role, server-verified `tenant_id`, actor and action). Chain each event with `hash = SHA-256(prev_hash || canonical_event)`. Periodically (e.g. hourly) export the batch plus its head hash to S3 with Object Lock in Compliance mode, or an equivalent, so that even a compromised admin or root cannot rewrite history.

### Cited Findings
- OWASP: "Include server-verified tenant context in tenant-scoped security and audit events"; make audit logs append-only through DB permissions or WORM storage and use tamper-evident mechanisms; separate tenant audit readers from platform auditors. — [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)
- S3 Object Lock implements a WORM model. In **Compliance mode** a locked version "can't be overwritten or deleted by any user, including the root user". Its retention can't be shortened, and the only early deletion is closing the AWS account. **Governance mode** allows deletion by holders of `s3:BypassGovernanceRetention`. Legal holds have no expiry. Object Lock requires versioning. It has been assessed by Cohasset for SEC 17a-4, CFTC and FINRA. — [AWS S3 Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html)

### Inferences
- Use Governance mode during development and Compliance mode (e.g. 1–7 years, per brand contracts) in production. The head hash of each exported batch can also be emailed or posted to brand admins, giving an independent anchor.
- MongoDB change streams can feed the exporter (a resumable cursor on the audit collection). A simple scheduled job reading `_id > last_exported` is also sufficient at this scale.
- Audit at least: logins and step-ups, role and grant changes, key operations, code-batch create, print, activate and revoke, bulk exports, super-admin impersonation, and verify-endpoint configuration changes.

### Gaps
- I did not fetch MongoDB change-streams documentation, GCP Bucket Lock, or published hash-chain designs (e.g. Crosby & Wallach, or Trillian/transparency logs) in this session.

---

## 5. Scan-anomaly and counterfeit detection from scan telemetry

### Takeaway
Industry practice (Scantrust, Ennoventure) centres on four signals:
- scan count per code;
- duplicate-serial events, where one code is scanned in different places;
- geographic mismatch against the intended market or channel (grey market);
- regional scan-density hotspots, including *missing* scans that reveal diversion.

The academic RFID literature shows trace-based clone detection works but is limited by incomplete visibility. Detection rates are high only at tuned false-alarm rates (e.g. 85.5% at 0.1% FA). For consumer QR, an explainable rules engine with tunable thresholds and a review queue is the right year-1 design. ML clustering can come later, once labelled data exists.

### Cited Findings
- Scantrust's investigation dashboard shows all scans, with failed or flagged scans in red: suspected counterfeit, blacklisted, inactive or unreadable code. It filters by Extended ID or serial, maps the most recent 2,000 scans in the filter, and uses scan count and verified/active-code scans to reveal copied codes. (From search summary; the help page returned 403 to direct fetch.) — [Scantrust Help: Counterfeit Investigation](https://help.scantrust.com/hc/en-us/articles/8078070294684-Counterfeit-Investigation)
- Scantrust defines grey-market goods as authentic products ending up where they are not supposed to be, so they are distinct from counterfeits and need distribution and location data. — [Scantrust: What is the grey market](https://www.scantrust.com/what-is-the-grey-market-how-does-it-affect-brands-and-consumers/)
- Ennoventure (vendor claims):
  - Its scan-analytics outputs include "anomalous scan events, geographic discrepancies, and duplicate serial number events." — [Ennoventure: Counterfeit monitoring tools 2026](https://ennoventure.com/resources/articles/counterfeit-monitoring-tools)
  - Its dashboards show geographic scan density and flag hotspots. — [Ennoventure brand protection services](https://ennoventure.com/brand-protection-services/)
  - It offers a regional map with dealer-channel hotspots. — [Ennoventure auto parts](https://ennoventure.com/counterfeit-auto-parts)
  - A case study found stock diversion by local distributors from a *low-scan* region. — [Ennoventure FMCG Missing Scans (PDF)](https://ennoventure.com/wp-content/uploads/2023/03/FMCG-Missing-Scans.pdf)
  - Its recovered-revenue figures (e.g. "$2.8M") are unverified marketing. — [Ennoventure case page](https://ennoventure.com/the-dark-side-of-supply-chain)
- Kezzler: the only material found was a Mar 2024 brochure for its Connected Products Platform (traceability and authenticity). It had no specific description of scan-anomaly analytics. — [Kezzler brochure (Microsoft-hosted PDF)](https://query.prod.cms.rt.microsoft.com/cms/api/am/binary/RW1lwaL)
- Lehtonen (ETH Zurich / Auto-ID Labs): dissertation "How to Secure Supply Chains Against Counterfeit Products Using Low-Cost RFID" (2010). Lehtonen, Michahelles and Fleisch proposed *probabilistic location-based authentication*: if all custodians shared location data, clone detection would be straightforward, but complete visibility is unrealistic because companies limit disclosure. (From search-result summaries; the PDF did not render in fetch.) — [ETH Research Collection (Lehtonen)](https://research-collection.ethz.ch/bitstream/handle/20.500.11850/151948/eth-1234-02.pdf); [Probabilistic Approach for Location Based Authentication](https://www.academia.edu/5961214/Probabilistic_Approach_for_Location_Based_Authentication)
- Zanetti, Fellmann and Capkun (2010), trace-based privacy-preserving clone detection for RFID supply chains: 85.5% clone detection at 0.1% false-alarm rate (abstract-level figure via search). — [ETH Research Collection](https://research-collection.ethz.ch/bitstream/handle/20.500.11850/153738/eth-6332-01.pdf)
- Zanetti, Capkun and Juels (NDSS 2013), "Tailing RFID Tags for Clone Detection": readers write random values into tags along the chain, forming a "tail". The authors report high detection and low false positives even under "highly fragmentary" visibility, without tag–reader crypto (EPC C1G2-compatible). — [NDSS 2013: Tailing RFID Tags for Clone Detection](https://www.ndss-symposium.org/ndss2013/ndss-2013-programme/tailing-rfid-tags-clone-detection/); [paper PDF](https://www.eecis.udel.edu/~ruizhang/CISC859/S17/Paper/p5.pdf)
- Further work: "Clone tag detection in distributed RFID systems" (PLoS ONE / PMC) and "Batch Clone Detection for RFID-enabled Supply Chain" (SMU). — [PMC5863942](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5863942/); [SMU InK](https://ink.library.smu.edu.sg/sis_research/2627)

### Inferences
- **Year-1 rules engine.** Each scan writes a `scan_event` (code_hash, ts, coarse geo from IP + optional GPS with consent, device fingerprint hash, UA, result) and updates per-code counters. Score each scan with:
  1. **Scan-count threshold** per product class (e.g. more than N distinct devices scanning one code: FMCG may expect 1–3 scans, durables more).
  2. **Geovelocity / impossible travel:** two scans of one code where distance / Δt exceeds a plausible speed (e.g. >900 km/h, or >X km within the same day for retail goods).
  3. **Geo-fence / grey market:** scan location outside the batch's intended market or region from shipment metadata.
  4. **Pre-activation / lifecycle:** a scan of a code not yet activated, recalled or revoked, or out of batch-date sequence.
  5. **Cluster / hotspot:** many distinct codes from one batch scanned in an unexpected small area, or one device scanning many codes (bulk harvesting).
  6. **Missing-scan regions:** expected sell-through with no scans, an Ennoventure-style diversion signal.

  Route results to `ok / warn / suspect`, with a brand-side review queue and a consumer message that does not reveal thresholds. Make each rule's parameters per-brand configurable and log every rule hit for later ML labelling.
- **Clone semantics for copyable QR:** The first legitimate scan cannot be distinguished from a clone's first scan on data alone. TrueScan's physical CDP layer (`algorithm/`) is the real discriminator. Telemetry rules tell the brand *where* copies circulate, consistent with the "incomplete visibility" limits in Lehtonen and Zanetti.
- **Volume:** At 1 lakh codes/month and a few scans per code, scan volume is likely in the low millions per year. Rules can run inline (synchronously) on each scan with Mongo indexes on `(code_hash, ts)` and a 2dsphere index. No streaming platform is needed.

### Gaps
- I found no public, detailed description of Kezzler's analytics, nor any published false-positive rates for geovelocity rules on consumer product scans.
- I did not obtain the full text of Lehtonen et al. 2009 ("Securing RFID systems by detecting tag cloning", Pervasive 2009) or exact figures from the Tailing paper.

---

## 6. Abuse of public verify endpoints: rate limiting, Turnstile, bots, quishing, domain choice

### Takeaway
Layer the defences:
- per-IP, per-device and per-tenant rate limits with HTTP 429 + `Retry-After`;
- invisible Turnstile (or similar) challenges only when risk is elevated, with server-side `siteverify` and your own replay tracking;
- high-entropy codes, so enumeration is futile;
- a short, brand-recognisable HTTPS verify domain that never asks for credentials or payment. That domain is the main anti-quishing control, because consumers are told to inspect the URL, distrust shorteners and avoid entering credentials or payment after a QR scan.

### Cited Findings
- Rate limiting should include tenant identity as one dimension alongside global, endpoint, user and IP limits, and should return HTTP 429 with `Retry-After`. Queues, DB connections and workers may need tenant-aware limits too. — [OWASP Multi-Tenant Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)
- Turnstile tokens must be validated server-side via `siteverify`. They are single-use and expire after 300 s, and reuse returns `timeout-or-duplicate`. Reuse detection is eventually consistent across Cloudflare's network, so track used tokens yourself. — [Cloudflare Turnstile server-side validation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- Quishing guidance:
  - Verify the destination before opening and "avoid opening links that use URL shorteners"; long or random-looking URLs are a red flag; use scanners with URL preview. — [Trend Micro: What is quishing](https://www.trendmicro.com/en_us/what-is/phishing/quishing.html); [AVG](https://www.avg.com/en/signal/what-is-quishing)
  - Fraudulent stickers placed over legitimate QR codes are easy. — [Yubico](https://www.yubico.com/blog/qr-code-phishing-attacks-quishing-what-to-know)
  - FBI advice is to verify sources before entering credentials. — [Tom's Guide on FBI warning](https://www.tomsguide.com/computing/online-security/dont-scan-that-qr-code-fbi-warns-hackers-adding-malicious-qr-links-in-emails)
  - Overview article. — [Cloud Security Alliance](https://cloudsecurityalliance.org/articles/quishing-is-here-and-it-s-hiding-in-plain-sight)
- 2025 quishing growth statistics are vendor-sourced and vary: Hoxhunt via Uniqode reports +25%, and KeepNet via Fox reports >26% of malicious links. Treat them as approximate. — [Uniqode](https://uniqode.com/blog/qr-code-security/secure-qr-codes-against-phishing-and-quishing-attacks); [Fox News](https://www.foxnews.com/tech/qr-code-scams-rise-73-americans-scan-without-checking)

### Inferences
- **Domain:** Use one short, stable, owned domain (e.g. `ts.<brandable>.tld` or a 2–4 letter domain) over HTTPS with HSTS (ideally preloaded). Brand-specific subdomains or paths are acceptable, but avoid third-party shorteners. Publish on-pack "Genuine checks only open <domain>" copy. The verify page must never request login, OTP, card or UPI details. Monitor lookalike domain registrations. Short domains also keep the QR in a lower version (section 1).
- **Responses:** The verify endpoint should return the same response time and shape for "unknown code" and "known code", to avoid an oracle. Add progressive friction after N failed lookups per IP or device. Keep authenticated APIs on a separate host.
- **Sticker-over attacks:** The scan-anomaly engine can flag codes scanned from many distinct locations. Tamper-evident print or the CDP layer addresses physical overlay.

### Gaps
- I did not fetch the OWASP Automated Threats (OAT) handbook or OWASP API4:2023 (Unrestricted Resource Consumption) pages directly.
- I found no official government guidance (e.g. NCSC or CERT-In) on recommended domain patterns for product-verification QR codes.

---

## 7. Background jobs at this scale: Mongo-backed queue vs Redis/RQ/Celery vs cloud queue

### Takeaway
At 1 lakh codes/month, jobs (batch code generation, PDF/print-file rendering, exports, audit export, anomaly roll-ups, emails/webhooks) number in the thousands per day at most. A MongoDB-backed queue (atomic `findOneAndUpdate` claim, lease/visibility timeout, retries, dead-letter) avoids a new piece of infrastructure and keeps job history queryable. Move to Redis-based (RQ/Celery/arq) or a cloud queue (SQS / Cloud Tasks) only when throughput, latency or scheduling needs exceed it.

### Cited Findings
- A MongoDB job queue uses `findOneAndUpdate` as the atomic claim step, with status fields, compound indexes on status and scheduled time, and retry and dead-letter handling. The source says it suits "low-to-medium throughput workloads (up to thousands of jobs/minute)" and recommends Redis Streams or RabbitMQ for very high throughput. — [OneUptime: Job queue with MongoDB (2026)](https://oneuptime.com/blog/post/2026-03-31-mongodb-job-queue/view); [OneUptime: queue workers and concurrency](https://oneuptime.com/blog/post/2026-03-31-mongodb-queue-workers-concurrency/view)
- Mongo-queue consumers are bound by `findOneAndUpdate` performance (index scans). A Mongo-backed queue library notes Kafka, RabbitMQ or Redis-based tools will perform better. — [mongomq2 README](https://raw.githubusercontent.com/morris/mongomq2/main/README.md); [docmq forum post](https://www.mongodb.com/community/forums/t/alpha-docmq-sqs-style-queues-backed-by-mongo-for-node-js/176896)
- FastAPI's built-in BackgroundTasks run in-process, which motivates a real job queue for durable work. — [bitdribble: FastAPI background jobs](https://bitdribble.github.io/webdev/2024/10/19/fastapi-background)
- Celery is a distributed message-passing task queue. User reviews cite occasional lost tasks (anecdotal). — [StackShare: Celery vs MongoDB](https://stackshare.io/stackups/celery-vs-mongodb)

### Inferences
- **Recommended:** A `jobs` collection with fields `{type, tenant_id, payload, status, run_at, attempts, max_attempts, locked_until, worker_id, last_error}` and an index on `(status, run_at)`. Run one or two worker processes (a separate Render worker service), make jobs idempotent with an idempotency key, add per-tenant concurrency caps (the OWASP tenant-aware throttling point), and a TTL-based cleanup on a *separate* history collection. Use a change stream or a short poll (1–2 s) to wake workers.
- **When to switch:** Switch when sub-second latency, high fan-out (webhooks to many brands), cron-like scheduling at scale, or >~1k jobs/minute are needed. Redis+arq/RQ is lightest for async FastAPI. Celery is heaviest but most featureful. SQS or Cloud Tasks suit the move off Render to a hyperscaler, since they bring no broker to operate.
- Do not use Atlas Triggers as the queue, because of vendor lock-in and harder local testing. This is my opinion and was not sourced.

### Gaps
- I found no rigorous 2025–2026 benchmark comparing MongoDB-backed queues with Celery, RQ or arq. The evidence above is tutorial or vendor-level.
- I did not verify Render's current background-worker pricing or Redis (Key Value) offering.
