# TrueScan Engine (PhoneCDP)

Anti-counterfeit labels that a shopper checks with a phone camera. Each label carries a
printed copy-detection pattern plus two DataMatrix codes; the engine reads the codes,
regenerates the original pattern from its seed, and scores the photo to tell a genuine
print from a copy.

## Layout

| Folder | What it is |
|---|---|
| `algorithm/` | The CDP engine. `cdp_engine.py` (generation, DataMatrix seed encoding, alignment, the four scoring tests, verdict), `calibration.py` (fits a better decision rule from labelled scans), `seam_band.py` (tamper-evident seal band), `cdp_analytics.py` (per-block plots and PDF report), `dm_color_config.py`. |
| `backend/` | The FastAPI server that deploys. `app.py` (patterns, labels, `/api/verify`), `api/` (one router per area: brand, godmode, print, recall, storefront, calibration, publish, seam), `auth.py`, `database.py` + `local_db.py` (MongoDB with offline JSON fallback), `artwork.py` (print PDFs), plus the legacy admin UI in `templates/`, `static/` and `ui/`. |
| `frontend/webapp/` | Shopper app: scan, verdict, product details, warranty, report a fake; calibration and seal-check benches. |
| `frontend/dashboard/` | Staff dashboard for brands, printing vendors and Godmode. |
| `research/notes/` | Research write-ups: counterfeit discrimination, DataMatrix sizing, branch changes, test cases, Phase 1 test report. |
| `research/experiments/` | Diagnostic and batch-test scripts run against the engine. Not part of the server. |
| `research/architecture/` | The cited research report behind the final architecture, its raw notes (`notes/`), and the superseded first draft. |
| `docs/` | System documentation. `ARCHITECTURE.md` is the final target architecture (not yet built); `ENGINE_MAP.md` is the closest to the current code; `DOCUMENTATION.md` describes an older version. |

The server imports the engine by plain module name. `backend/config.py` puts `algorithm/`
on the Python path, so run the server from `backend/`.

## Run

**Backend** (Python 3.11):

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env      # leave values blank to run offline
python app.py             # http://localhost:8000
python worker.py          # second process: background jobs (audit anchors, closing jobs)
pytest                    # 100 tests, no database or network needed
```

With no `MONGODB_URI` the server runs on an in-memory database and makes throwaway keys in
`backend/data/dev_keys.json`; nothing is kept between runs unless `DEV_DB=json`. Set
`APP_ENV=production` and the server refuses to start without `MONGODB_URI`, `TRUESCAN_MASTER_KEY`
and `LOOKUP_HMAC_KEYS` (see `backend/.env.example` for how to make them). Real DataMatrix
codes need the native `libdmtx` library (`libdmtx0t64` in the Docker image); without it,
print files can't be built or checked on that machine.

**Backend in Docker** (build from the repo root, because the image needs `algorithm/` too):

```bash
docker build -f backend/Dockerfile -t truescan-engine .
docker run -p 8000:8000 truescan-engine
```

**Frontends** (each is its own npm project):

```bash
cd frontend/webapp        # or frontend/dashboard
npm install
npm run dev               # npm run build, npm run test
```

Point a frontend at the engine with `VITE_API_BASE_URL`; without it the webapp runs on
mock data.

**Research scripts** add `algorithm/` and `backend/` to their own path, so run them from
anywhere, e.g. `python research/experiments/batch_test_runner.py`.

## Deploy

`render.yaml` deploys the backend as a Docker web service, building `backend/Dockerfile`
with the repo root as the build context, plus a `worker` service running `python worker.py`
(the worker needs a paid Render plan: budget not decided). The two frontends are separate
static sites; their root directories are `frontend/webapp` and `frontend/dashboard`.

Before the first production deploy: set `TRUESCAN_MASTER_KEY` and `LOOKUP_HMAC_KEYS`
(and keep a copy of them off Render), deploy the dashboard in the same release as the
backend (admins now have to set up an authenticator on first sign-in), and set
`VERIFY_BASE_URL` once the verification domain exists. Existing printing-partner accounts
become vendor accounts automatically at startup.
