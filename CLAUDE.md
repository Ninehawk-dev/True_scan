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

## Status: empty container

Nothing has been built here yet. There is no stack, no framework and no build
step chosen. Don't scaffold a project, pick a framework, or invent a structure
until Ayan says what this is meant to be.

```
~/Truescan_Engine/                          top-level project folder
└── Truescan_EngineProd/                    this workspace
    ├── CLAUDE.md                           this file
    ├── .gitignore
    ├── .vscode/tasks.json                  local preview task (port 8002)
    └── Truescan_EngineProd.code-workspace  open this in VS Code
```

The workspace points at this folder, so anything added or cloned in as a
subfolder shows up automatically.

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
