# Truescan_EngineProd

Standalone workspace. Created 2026-09-02.

## Hard rule: this workspace is isolated

This workspace lives under its own top-level folder, `~/Truescan_Engine/`.
It does not sit inside `~/Projects/`, and it is **not** part of, or downstream
of, either workspace that does:

- `~/Projects/prapt-website/` — Prapt Logistics (praptlogistics.com)
- `~/Projects/ninehawk-truescan/` — the NineHawk / TrueScan website

Rules that apply to anything built here:

- **Never read from, write to, or import from those folders.** No shared
  modules, no `../` paths, no symlinks pointing out of this folder.
- **Never copy content, assets, styling, palette, copy, pricing or config**
  across from them. If something looks like it should be reused, re-derive it
  here or ask first.
- **No shared git history or remote.** This gets its own repo and its own
  remote if and when one is needed — never a branch or subdirectory of theirs.
- **No shared deploy target.** Separate project, separate domain/host,
  separate credentials.
- The name overlap ("truescan") is naming only. Treat it as an unrelated
  codebase.

## Layout

The PhoneCDP / TrueScan anti-counterfeit system, organised by area (2026-12-15).
See `README.md` for how to run each part.

```
Truescan_EngineProd/
├── algorithm/    CDP engine: pattern generation, DataMatrix seed codes, verification
├── backend/      FastAPI server (deploys): app.py, api/ routers, auth, database, Dockerfile
├── frontend/
│   ├── webapp/     shopper scanner app (React)
│   └── dashboard/  brand / partner / godmode dashboard (React)
├── research/
│   ├── notes/        research write-ups and test reports
│   ├── experiments/  diagnostic and batch-test scripts
│   └── architecture/ research report + notes behind docs/ARCHITECTURE.md, and the old draft
├── docs/         ARCHITECTURE.md (final target design, not yet built), ENGINE_MAP.md, DOCUMENTATION.md
└── render.yaml   Render deploy blueprint (builds backend/Dockerfile from the repo root)
```

Phases 0 and 1A of `docs/ARCHITECTURE.md` are built (roles: godmode, brand_admin, brand_member,
vendor_admin, vendor_operator). Backend tests: `cd backend && .venv/Scripts/python -m pytest`.
Dashboard: `cd frontend/dashboard && npm test && npm run build`.

`backend/config.py` adds `algorithm/` to the Python path, so the server imports
the engine modules by plain name (`from cdp_engine import ...`).

## To fill in once the work starts

Delete each line as it gets answered.

- [ ] What this project actually is
- [ ] Stack and build command (or "static, no build")
- [ ] Repo URL and remote, if it gets one
- [ ] How it deploys, and whether there is a staging environment
- [ ] Domain, if any
- [ ] Brand tokens — colours, type — defined fresh here, not borrowed
- [ ] Facts that must not be invented: pricing, names, claims, contact details

## Local preview

⇧⌘P → *Run Task* → **Preview (port 8002)**. Port 8002 is deliberate — Prapt
uses 8000 and NineHawk/TrueScan uses 8001, so all three can run at once.
