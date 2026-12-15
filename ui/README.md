# TrueScan — UI/UX trial

A UI layer over the existing PhoneCDP engine. **No engine files are read, imported or modified.**
Plain HTML/CSS/JS — no npm, no build step.

## Run

```bash
python3 ui/serve.py            # → http://localhost:8002
```

Everything is browsable immediately in **Mock** mode with no backend.

To drive the real engine, start it separately, then flip the top-bar switch to **Live engine**:

```bash
python3 app.py                # wherever the engine lives — it binds :8000
python3 ui/serve.py --engine http://127.0.0.1:8000
```

`serve.py` proxies `/api/*` to the engine so the browser sees one origin. That is deliberate:
`app.py` has no CORS middleware, and the proxy means it doesn't need one.

## Testing the camera on a phone

`getUserMedia` requires a secure context. `localhost` counts; **your laptop's LAN IP over http does not** —
the camera will be silently blocked. Two ways round it:

```bash
# self-signed cert
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 30 -subj "/CN=truescan.local"
python3 ui/serve.py --cert cert.pem --key key.pem     # then accept the warning on the phone

# or a tunnel
cloudflared tunnel --url http://localhost:8002
```

## Screens

| File | Who | Notes |
|---|---|---|
| `index.html` | — | Launcher + what's real vs mocked |
| `scanner.html` | consumer | Auto-capture, verdict, product page |
| `internal.html` | staff | Same gate + diagnostics + ground-truth labelling |
| `brand.html` | brand | Scan analytics, cloned-label alerts, recalls |
| `mfg.html` | factory | Batch generation, print-quality gate |

## The auto-capture gate

`scan.js` computes four signals per frame from real pixels, on a 180×240 analysis canvas:

- **fill** — extent of high-contrast content in the reticle (distance proxy)
- **sharp** — variance of the Laplacian (focus)
- **motion** — mean frame-to-frame delta (steadiness)
- **brightness** + overexposed fraction (lighting)

All must pass for `lockFrames` consecutive frames (default 6), then a burst of 5 frames fires
and the **sharpest** one is uploaded. Thresholds are live-tunable on the internal screen.

### The one stub that matters

The gate *should* be driven by a real DataMatrix decode — it proves the label is present and
readable, and its corners give exact distance and tilt. That hook is:

```js
TS.scan.detectDM = (ctx, roi) => ({ ok: true, widthPx, tiltDeg });   // or null
```

Wire `zxing-cpp` WASM there — the same decoder the engine uses server-side — and `fill` drops
back to being a fallback.

## What is mocked, and why

The engine has `patterns`, `verifications` and `counters` collections and nothing else. So there is
no server-side source for: product details, FSSAI licence, batch, mfg/expiry, warnings, demos,
recalls, coupons, scan geography, or cloned-label detection. Those are generated in `app.js`
(`TS.mock`) and marked in the UI. Adding them needs the product/batch/recall/scan_event tables.

## Known limits of this trial

- **No auth.** The engine has none either — `DELETE /api/patterns/{id}` is open to anyone who can
  reach it. Nothing here should be exposed beyond localhost.
- **One frame is uploaded, not the burst.** `POST /api/verify` takes a single file. Picking the
  sharpest frame is a real gain with zero backend change; true multi-frame merge is a backend job.
- **iOS Safari** caps `getUserMedia` well below the still-camera resolution. Check the camera
  resolution readout on the internal screen against a real iPhone before committing to a web
  consumer app — at a 7.5 mm pattern there is no resolution to spare.
