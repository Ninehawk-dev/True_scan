# CLAUDE.md — TrueScan consumer webapp

Read `truescan-spec.md` for the full spec and `truescan-wireframe.html` for the visual reference before writing code. This file is the working agreement.

## What we're building
A mobile-first React web app for verifying that a physical product is genuine by scanning its QR/barcode, then viewing product info, traceability, scan history, and reporting fakes. Build **mock-first** — no real backend.

## Stack (don't deviate without asking)
React 18 + TypeScript · Vite (HTTPS dev server) · React Router v6 · Tailwind CSS · `@zxing/browser` for scanning · `lucide-react` icons · Vitest + React Testing Library. No component library, no Redux.

## Project structure
```
src/
  components/ui/     # Button, TopBar, BottomTabBar, Chip, Card, KeyValueRow, Placeholder, VerdictBadge
  features/          # CameraScanner, JourneyTimeline, HistoryList, ReportForm, WarrantyForm, ...
  screens/          # one file per screen (Home, Scan, ManualCode, Verifying, Result, ProductDetails, Journey, History, Report, ReportSuccess, Warranty)
  services/         # verificationService.ts (mock impl + fixtures) behind an interface
  hooks/            # useVerification (state machine), etc.
  lib/              # types.ts, formatting helpers
  routes.tsx        # route table
```

## Conventions
- TypeScript strict mode on. No `any`. Shared types live in `src/lib/types.ts`.
- Functional components + hooks only. One component per file, named export.
- Style with Tailwind utilities using the theme tokens (Section 8 of the spec) — no hardcoded hex in components, no inline styles except dynamic values.
- Data access goes through `verificationService` only. Screens never hold fixtures directly.
- Model the verify flow as an explicit state machine (see spec §4), not scattered booleans.
- Color is meaningful: `ok`/green = authentic, `bad`/red = counterfeit/alert. Don't use them decoratively.
- Accessibility is not a final step: real `<button>`s, labels on inputs, visible focus, respect `prefers-reduced-motion`.
- Keep it wireframe-fidelity: structural and clean. Use `Placeholder` for image slots; don't invent branding.

## Workflow
- Work in the phases from spec §9. **Stop after each phase for review.**
- After each phase: `npm run dev` must start clean, `npm run build` must pass, and the phase's screens must be reachable.
- Write Vitest tests for the verify state machine and the mock service (Phase 7, but don't break testability earlier).
- Small, reviewable commits per phase. Don't refactor earlier phases without flagging it.

## Commands
```
npm install
npm run dev      # HTTPS dev server — required for camera on device
npm run build
npm run test
```

## Gotchas
- `getUserMedia` needs HTTPS or localhost. Configure Vite HTTPS so scanning works on a phone over LAN.
- Always provide the manual-code fallback; camera permission can be denied.
- Screens 5 (Genuine) and 6 (Alert) share the route `/result/:code`; the verdict picks the layout. `not_found` has no product card.
- The Verifying route should `navigate(..., { replace: true })` so Back doesn't land on the spinner.
