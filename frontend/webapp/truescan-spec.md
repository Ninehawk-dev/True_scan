# TrueScan — Consumer Webapp Build Spec

A mobile-first web app that lets a shopper verify a physical product is genuine by scanning the QR/barcode on its packaging, then view product info, supply-chain traceability, scan history, and report counterfeits.

This document is the source of truth for the build. A clickable wireframe (`truescan-wireframe.html`) accompanies it — keep it in the repo and use it as the visual reference for layout, flow, and states.

---

## 1. How to build this with Claude Code

1. Put this file, `CLAUDE.md`, and `truescan-wireframe.html` at the repo root.
2. Open Claude Code in the repo and start with:
   > "Read truescan-spec.md and CLAUDE.md, then do Phase 0 from the build plan. Stop after each phase so I can review."
3. Work phase by phase (Section 9). Don't skip ahead — later phases assume the earlier scaffolding exists.

Build **mock-first**: everything runs off an in-memory mock service (Section 6) with no backend required. A real API can be swapped in behind the same interface later.

---

## 2. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| Framework | React 18 + TypeScript | |
| Build tool | Vite | Fast dev server, HTTPS for camera access |
| Routing | React Router v6 | |
| Styling | Tailwind CSS | Tokens in Section 8 → `tailwind.config` theme |
| QR/barcode scanning | `@zxing/browser` | Handles QR + common 1D barcodes via `getUserMedia` |
| State | React Context + hooks | No Redux; app state is small |
| Icons | `lucide-react` | |
| Tests | Vitest + React Testing Library | Cover the verify state machine + mock service |

Keep dependencies minimal. Do not add a component library — build the small set of primitives in Section 5.

> **Camera note:** `getUserMedia` requires HTTPS (or `localhost`). Configure Vite dev server with HTTPS so scanning works on a phone over LAN. Provide a manual-code fallback for when camera permission is denied.

---

## 3. Screens & routes

Twelve screens, mapped to routes. All render inside a mobile-width app shell (max 420px, centered) with a bottom tab bar on the primary screens.

| # | Screen | Route | Tab bar? |
|---|---|---|---|
| 1 | Home | `/` | ✅ Home |
| 2 | Scan | `/scan` | ✅ Scan |
| 3 | Manual code entry | `/scan/manual` | — |
| 4 | Verifying (transient) | `/verify/:code` | — |
| 5 | Result — Genuine | `/result/:code` | ✅ More |
| 6 | Result — Alert | `/result/:code` | ✅ More |
| 7 | Product details | `/product/:id` | ✅ More |
| 8 | Journey / traceability | `/product/:id/journey` | ✅ More |
| 9 | Scan history | `/history` | ✅ History |
| 10 | Report a fake | `/report` (optional `?code=`) | — |
| 11 | Report sent | `/report/success` | — |
| 12 | Register warranty | `/product/:id/warranty` | ✅ More |

Screens 5 and 6 are the **same route** — the verdict (`authentic` vs `suspicious`/`not_found`) determines which layout renders. Screen 4 is a transient loading state; implement as a route that runs the mock verify call then `navigate`s to `/result/:code` (replace history so Back skips it).

The bottom tab bar has four items: **Home**, **Scan**, **History**, **More** (More highlights on all product/result screens).

---

## 4. Core flow — verify state machine

The heart of the app. Model it explicitly (e.g. a `useVerification` hook or a small reducer) rather than scattering booleans.

```
idle
 └─ user scans code OR submits manual code
     → verifying         (call verifyCode(code))
         ├─ success + authentic   → result:authentic
         ├─ success + suspicious  → result:suspicious   (code reused / wrong region)
         ├─ success + not_found   → result:not_found    (no matching record)
         └─ error (network/camera)→ error state (retry)
```

State shape:

```ts
type VerifyState =
  | { status: 'idle' }
  | { status: 'verifying'; code: string }
  | { status: 'done'; result: VerificationResult }
  | { status: 'error'; message: string; code?: string };
```

Result screens read from `VerificationResult` (Section 6). Every scan — genuine or not — is written to scan history.

---

## 5. Component inventory

Primitives (`src/components/ui/`):
- `Button` — variants: `primary`, `ghost`, `ok`, `bad`; full-width by default.
- `TopBar` — back button + title + optional right action.
- `BottomTabBar` — 4 tabs, active state driven by route.
- `Chip` — filter/selectable pill.
- `KeyValueRow` — label/value spec row.
- `Placeholder` — dashed image box (`IMG` / caption) for wireframe-fidelity image slots.
- `VerdictBadge` — large circular ok/bad badge with icon.
- `Card` — bordered container.

Feature components (`src/features/`):
- `CameraScanner` — wraps `@zxing/browser`; renders viewport + reticle + scan line; emits `onDetected(code)`; handles permission-denied → prompt to use manual entry.
- `ScanReticle` — the corner-framed scan target with animated sweep line (respect `prefers-reduced-motion`).
- `ProductSummaryCard`, `SpecList`, `SellerList`.
- `JourneyTimeline` — vertical timeline of `JourneyEvent[]`, done vs pending nodes.
- `HistoryList` + `HistoryItem` — with All/Genuine/Flagged filter.
- `ReportForm` — issue-type chips, store field, photo upload (stub), notes.
- `WarrantyForm` — auto-filled product, name/email/date.

---

## 6. Mock data & service contract

All data flows through `src/services/verificationService.ts`. Start with an in-memory implementation seeded with fixtures; keep the interface stable so a real API can replace it.

```ts
export interface VerificationService {
  verifyCode(code: string): Promise<VerificationResult>;   // ~800ms delay
  getProduct(id: string): Promise<Product>;
  getJourney(id: string): Promise<JourneyEvent[]>;
  getHistory(): Promise<ScanRecord[]>;
  submitReport(input: ReportInput): Promise<{ ref: string }>;
  registerWarranty(input: WarrantyInput): Promise<{ ok: true }>;
}
```

Types:

```ts
type Verdict = 'authentic' | 'suspicious' | 'not_found';

interface VerificationResult {
  code: string;
  verdict: Verdict;
  firstScan: boolean;
  scanCount: number;
  lastLocation?: string;
  flags: string[];          // human-readable reasons, shown on alert screen
  product?: Product;        // present for authentic + suspicious, absent for not_found
}

interface Product {
  id: string; name: string; brand: string;
  images: string[];         // may be empty → use Placeholder
  volume?: string; batchNo: string;
  mfgDate: string; expiryDate: string; mrp?: string; origin: string;
  description: string; sellers: string[];
}

interface JourneyEvent { date: string; title: string; location: string; done: boolean; }
interface ScanRecord { id: string; productName: string; scannedAt: string; verdict: Verdict; }
interface ReportInput { code?: string; issueType: string; store?: string; notes?: string; photos?: File[]; }
interface WarrantyInput { productId: string; name: string; email: string; purchaseDate: string; }
```

Seed at least three fixtures so all branches are demoable:
- A **genuine, first-scan** code (e.g. `TS-4XK9-2210-QW`) → the Aurora Vitamin C Serum from the wireframe.
- A **suspicious** code → `verdict: 'suspicious'`, `scanCount: 142`, flags like `"Code already used"`, `"Scanned in a different region"`.
- Any unknown code → `not_found`.

Make `verifyCode` deterministic on the input so the demo branches are repeatable.

---

## 7. Per-screen requirements

**Home** — Logo + notifications/profile icons; hero with scan-frame graphic and the primary **Verify a product** CTA → `/scan`; 2×2 quick grid (Manual code, Scan history, Report a fake, Learn more).

**Scan** — Live camera viewport with reticle + sweep line; flashlight / gallery / flip-camera controls (flashlight toggles torch if supported, others may be stubs); "Enter code manually" fallback. On detect → `/verify/:code`.

**Manual code** — Single code input, "where to find the code" illustration slot, **Verify code** button → `/verify/:code`.

**Verifying** — Spinner + step checklist (format valid → found in registry → checking scan count). Runs `verifyCode`, then `navigate('/result/:code', { replace:true })`.

**Result — Genuine** — Green `VerdictBadge`, "Genuine product ✓", product summary card, "first scan" trust pill (only when `firstScan`), key specs, buttons: View full details / Trace journey / Scan another.

**Result — Alert** (`suspicious` or `not_found`) — Red badge, "Could not verify", a reasons card built from `flags` (code status, times scanned, last location), a "what to do" card, buttons: **Report this product** → `/report?code=` / Try again. For `not_found` there's no product card.

**Product details** — Image gallery slot, name/brand + Verified pill, spec list, description, feature buttons (Trace journey, Register warranty), authorised-sellers card, share action.

**Journey** — Vertical timeline factory → your scan (last node = "You scanned it", first consumer scan). Map slot placeholder.

**History** — All/Genuine/Flagged filter chips; list of `ScanRecord`s with verdict pill; tapping an item reopens its result. Empty state: "No scans yet — verify your first product."

**Report a fake** — Issue-type chips (Code failed / Looks fake / Bad quality / Other), store field, add-photos slot, notes; submit → `submitReport` → `/report/success` showing the returned ref.

**Report sent** — Confirmation with reference number; back to home.

**Register warranty** — Product auto-filled from scan; name/email/purchase-date; activate → success confirmation.

---

## 8. Design tokens

Wireframe fidelity: clean, structural, mostly monochrome, with color reserved for verdict state. Put these in the Tailwind theme.

```
ink        #2b2d31   (primary text, primary buttons)
muted      #8a8d93   (secondary text)
line       #c7cace   (borders)
line-strong#9a9ea4
panel      #ffffff
fill       #dfe1e4   (placeholder blocks)
fill-2     #eceef0
ok         #1f9d55   ok-bg  #e6f4ec   (authentic)
bad        #d23b3b   bad-bg #fbe9e9   (counterfeit / alert)
warn       #c98a1b   warn-bg#fbf1dd
radius     14px
```

Font: system UI stack. Max content width 420px, centered, with a subtle device frame optional on desktop. Buttons full-width, 12–14px radius. Respect `prefers-reduced-motion` for the scan sweep and spinner.

---

## 9. Build plan (phases)

Stop for review after each phase.

- **Phase 0 — Scaffold.** Vite + TS + Tailwind + Router; HTTPS dev server; theme tokens; `AppShell`, `BottomTabBar`, base UI primitives; routes stubbed to empty screens.
- **Phase 1 — Home + navigation.** Home screen, tab bar wiring, all routes reachable.
- **Phase 2 — Scan + manual entry.** `CameraScanner` with `@zxing/browser`, reticle, permission handling, manual fallback.
- **Phase 3 — Verify flow.** Mock service + fixtures, verify state machine, Verifying screen, both result branches (authentic / suspicious / not_found).
- **Phase 4 — Product details + journey.** Details screen, spec list, `JourneyTimeline`.
- **Phase 5 — History.** List, filters, empty state, records written on every verify.
- **Phase 6 — Report + warranty.** Forms + success screens.
- **Phase 7 — Polish.** Accessibility (focus states, labels, keyboard), responsive down to 360px, reduced-motion, error/empty states, and Vitest coverage for the state machine + service.

---

## 10. Acceptance criteria

- The full verify path works end-to-end from a real phone camera over LAN (HTTPS), plus a manual-code path.
- All three verdict branches render correctly and are reachable via seeded codes.
- Denying camera permission shows a clear message and routes to manual entry (never a blank/broken screen).
- Every verification appears in history with the right verdict pill.
- Swapping the mock `VerificationService` for another implementation requires no screen changes.
- Keyboard-navigable with visible focus; passes basic color-contrast; honors reduced motion.
- Layout holds from 360px up; content stays centered and readable on desktop.

---

## 11. Explicitly out of scope (v1)

Auth/login, real backend & database, NFC tap-to-verify, push notifications, i18n, and brand/admin dashboards. Leave clean seams (the service interface, a `user` context stub) so these slot in later.
