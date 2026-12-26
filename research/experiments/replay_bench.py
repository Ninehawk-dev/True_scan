"""Replay the kept bench photos through the engine and the scan decision, and print how each kind
of label came out. Run it before moving any line: it shows whether originals and each copy type
separate, and what a changed limit would do, without touching a shopper's scan.

Where it runs
    Inside the server container, where the bench photos and the label keys are. The script is not
    part of the image, so copy it in first (and remove it after):
        docker cp replay_bench.py truescan-app:/tmp/replay_bench.py
        docker exec -w /app/backend -e BACKEND_DIR=/app/backend truescan-app python /tmp/replay_bench.py
    Or on a computer with a folder of photos sorted into one sub-folder per kind
    (original/, copy_bw/, copy_colour/, copy_scan_print/, copy_screen/, reprint/):
        python replay_bench.py --dir path/to/bench
    Reading a colour-matrix label needs MATRIX_KEYS; without them every photo reads as no code.

What it changes
    Nothing. It reads bench_photos from the bench database (BENCH_DATABASE_URL, the server's
    Postgres) and the photos they point to, and prints.
    `--blur-limit` and `--line` only change this run's copy of the engine.

Fit and check
    Choose limits on the labels in the fit half and judge them on the check half (`--half`):
    labels are split by pattern id, never by photo, so several photos of one label can't
    flatter a limit.

The gate
    The last lines say, per phone and per way of taking the photo, how the two-sign copy rule
    (scan_decision.copy_signs) did, and whether its limits may stay: on each phone no original
    flagged and at least 9 of 10 decoded copies caught, from at least 10 of each. The same photo
    uploaded twice counts once.
"""
import argparse
import hashlib
import os
import sys
import tempfile
from collections import Counter, defaultdict

_REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# The server code is in the backend repo: point BACKEND_DIR at a checkout of it. The engine is found
# beside this repo's backend, or beside BACKEND_DIR (as in the server image: /app/algorithm).
_BACKEND = os.environ.get("BACKEND_DIR") or os.path.join(_REPO, "backend")
_ALGORITHM = os.environ.get("ALGORITHM_DIR") or next(
    (p for p in (os.path.join(_REPO, "algorithm"), os.path.join(os.path.dirname(_BACKEND), "algorithm"))
     if os.path.isdir(p)), os.path.join(_REPO, "algorithm"))
sys.path[:0] = [_ALGORITHM, _BACKEND]

import cdp_engine  # noqa: E402
import scan_attempts  # noqa: E402
import scan_decision  # noqa: E402

KINDS = ("original", "counterfeit", "copy_bw", "copy_colour", "copy_scan_print", "copy_screen", "reprint")
MEASURES = ("score", "chroma_separation", "pattern_blur_blocks", "pattern_fit", "px_per_cell", "unread",
            "tone_mid", "tone_light", "tone_light_grid", "pm_tone_highlight", "pm_edge_ratio", "pm_bleed", "pm_red_C",
            "sep_rg", "sep_rb", "sep_gb", "tc_3", "tc_4", "tc_shape_6")
PHOTO_TYPES = (".jpg", ".jpeg", ".png", ".webp")


def wire_engine():
    """Give the engine what the server gives it at start-up (backend/app.py): the label lookup, the
    colour-matrix keys and the stored-seed check. Without them every colour label reads as no code.
    Reads only."""
    try:
        import codes
        import database
        import matrix_keys
        database.init_db()
    except Exception as exc:  # a computer without the database: grids read, but name no label
        print(f"Engine not connected to the label registry ({exc!r}); colour labels will read as no code.")
        return
    cdp_engine.PATTERN_LOOKUP = codes.find_by_seed
    cdp_engine.MATRIX_KEY_LOOKUP = matrix_keys.key
    cdp_engine.MATRIX_SEED_CHECK = codes.matrix_seed_matches


def photos_from_db():
    """(kind, label id or None, photo path, bench details) for every kept bench photo (bench database,
    bench_photos). The details are what the person said when uploading: phone, light, note (write
    the printer and copier there, e.g. "printer=office laser copier=shop A"), and when."""
    import bench_store
    import database
    for row in bench_store.store().all("bench_photos"):
        bench = row.get("bench") or {}
        if not bench.get("photo"):
            continue
        try:
            path = database.private_file_path(bench["photo"])
        except FileNotFoundError:
            continue
        if os.path.exists(path):
            details = {k: bench.get(k) for k in ("phone", "light", "note", "capture")}
            details["taken"] = str(row.get("created_at") or "")
            yield bench.get("truth") or "unknown", row.get("pattern_id"), path, details


def photos_from_dir(root):
    for kind in sorted(os.listdir(root)):
        folder = os.path.join(root, kind)
        if not os.path.isdir(folder):
            continue
        for name in sorted(os.listdir(folder)):
            if name.lower().endswith(PHOTO_TYPES):
                yield kind, None, os.path.join(folder, name), {}


def spread(values):
    nums = sorted(v for v in values if isinstance(v, (int, float)))
    if not nums:
        return "-"
    return f"{nums[len(nums) // 2]:.3f} ({nums[0]:.3f}-{nums[-1]:.3f}, n={len(nums)})"


def replay(path, line, scratch, capture_path=None):
    # The engine writes its working images next to the scan; keep them out of the server's uploads.
    result = cdp_engine.verify_pattern(path, uploads_dir=scratch)
    attempt = scan_decision.assess(result, capture_path=capture_path)
    # One photo judged alone, as the bench does: does it pass, and if not, why.
    if attempt.kind == "pass" and (attempt.measures.get("score") or 0) < line:
        attempt.kind, attempt.reason = "label", scan_decision.PRINT_MISMATCH
    return attempt


# (measure, limit in scan_decision): each is a sign of a copy when the measure is below its limit.
SIGNS = (("tc_4", "PALE_TC4"), ("pm_red_C", "RED_WEAK"), ("red_separation", "RED_SEPARATION"))
GATE_PHOTOS, GATE_CAUGHT = 10, 0.9


def signs_with(measures, limits):
    """scan_decision.copy_signs with other limits."""
    kept = {name: getattr(scan_decision, name) for _, name in SIGNS}
    try:
        for name, value in limits.items():
            setattr(scan_decision, name, value)
        return scan_decision.copy_signs(measures)
    finally:
        for name, value in kept.items():
            setattr(scan_decision, name, value)


def sign_value(measures, key):
    if key == "red_separation":
        pair = [measures.get("sep_rg"), measures.get("sep_rb")]
        return None if None in pair else min(pair)
    return measures.get(key)


def fit_limits(rows):
    """For each sign, the limit that best splits these copies from these originals, in the middle of
    the gap it falls in."""
    limits = {}
    for key, name in SIGNS:
        points = [(sign_value(r["measures"], key), r["truth"] == "original") for r in rows]
        points = [p for p in points if p[0] is not None]
        values = sorted({v for v, _ in points})
        originals = max(1, sum(o for _, o in points))
        copies = max(1, len(points) - sum(o for _, o in points))

        def split(cut):
            return (sum(v < cut for v, o in points if not o) / copies - sum(v < cut for v, o in points if o) / originals)
        cuts = [(a + b) / 2 for a, b in zip(values, values[1:])]
        if cuts:
            limits[name] = max(cuts, key=split)
    return limits


def print_gate(rows):
    """The two-sign rule per phone and capture path, then with each label judged by limits chosen
    without it. Only decoded labels count: an undecoded one can't be answered Registered."""
    decoded = [r for r in rows if r["measures"].get("grid_status") == "ok"
               and (r["truth"] == "original" or r["truth"].startswith("copy"))]
    if not decoded:
        return
    print(f"Copy rule: {scan_decision.COPY_SIGNS} signs of " +
          ", ".join(f"{key} < {getattr(scan_decision, name)}" for key, name in SIGNS))

    def tally(mine, count):
        originals = [count(r) for r in mine if r["truth"] == "original"]
        copies = [count(r) for r in mine if r["truth"] != "original"]
        need = scan_decision.COPY_SIGNS
        return (len(originals), sum(n >= need for n in originals), len(copies), sum(n >= need for n in copies))

    groups = defaultdict(list)
    for r in decoded:
        groups[(r.get("phone") or "phone not said", r.get("capture_path") or "path not said")].append(r)
    now = lambda r: scan_decision.copy_signs(r["measures"])  # noqa: E731
    for (phone, path), mine in sorted(groups.items()):
        n_o, flagged, n_c, caught = tally(mine, now)
        registered = sum(r["truth"] != "original" and r["kind"] == "pass" for r in mine)
        print(f"  {phone} / {path}: originals flagged {flagged} of {n_o}, decoded copies caught {caught} of {n_c}, "
              f"copies answered Registered {registered}")
        print(f"      signs shown: originals {sorted(Counter(now(r) for r in mine if r['truth'] == 'original').items())}, "
              f"copies {sorted(Counter(now(r) for r in mine if r['truth'] != 'original').items())}")

    held = {}
    for label in {r["pattern_id"] for r in decoded}:
        held[label] = fit_limits([r for r in decoded if r["pattern_id"] != label])
    n_o, flagged, n_c, caught = tally(decoded, lambda r: signs_with(r["measures"], held[r["pattern_id"]]))
    print(f"  Limits chosen without the label being judged: originals flagged {flagged} of {n_o}, copies caught {caught} of {n_c}")

    phones = defaultdict(list)
    for r in decoded:
        phones[r.get("phone") or "phone not said"].append(r)
    for phone, mine in sorted(phones.items()):
        n_o, flagged, n_c, caught = tally(mine, now)
        enough = n_o >= GATE_PHOTOS and n_c >= GATE_PHOTOS
        passed = enough and flagged == 0 and caught >= GATE_CAUGHT * n_c
        print(f"  Gate, {phone}: " + ("PASS" if passed else "FAIL" if enough else
                                      f"not enough photos ({n_o} originals, {n_c} decoded copies; {GATE_PHOTOS} of each)"))
    print("  The gate also needs two copiers; write copier=... in the note.")


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dir", help="a folder with one sub-folder per kind of label, instead of the kept bench")
    parser.add_argument("--blur-limit", type=float, help="try another MAX_PATTERN_BLUR_BLOCKS for this run")
    parser.add_argument("--line", type=float, help="try another registered line (THRESHOLD_AUTHENTIC) for this run")
    parser.add_argument("--half", choices=("fit", "check", "all"), default="all",
                        help="only labels with an even (fit) or odd (check) pattern id")
    parser.add_argument("--each", action="store_true", help="also print one line per photo")
    parser.add_argument("--json", help="write every photo's truth, bench details and all measures here, "
                                       "for signal_report.py")
    args = parser.parse_args()

    if args.blur_limit is not None:
        cdp_engine.MAX_PATTERN_BLUR_BLOCKS = args.blur_limit
    line = args.line if args.line is not None else cdp_engine.THRESHOLD_AUTHENTIC
    if args.line is not None:
        cdp_engine.THRESHOLD_AUTHENTIC = args.line

    wire_engine()
    photos = list(photos_from_dir(args.dir) if args.dir else photos_from_db())
    if args.half != "all":
        want = 0 if args.half == "fit" else 1
        photos = [p for p in photos if p[1] is not None and p[1] % 2 == want]
    if not photos:
        print("No bench photos found.")
        return

    by_kind = defaultdict(list)
    seen = set()
    each, rows = [], []
    with tempfile.TemporaryDirectory(prefix="replay_bench_") as scratch:
        for n, (kind, label, path, details) in enumerate(photos, 1):
            with open(path, "rb") as f:
                digest = hashlib.sha256(f.read()).hexdigest()
            if digest in seen:
                continue
            seen.add(digest)
            capture_path = scan_attempts.capture_path(details.get("capture"))
            try:
                attempt = replay(path, line, scratch, capture_path)
            except Exception as exc:  # one bad file must not stop the run
                print(f"  {os.path.basename(path)}: engine error {exc!r}")
                continue
            by_kind[kind].append(attempt)
            if args.each:
                each.append((kind, label, os.path.basename(path), attempt))
            rows.append({"truth": kind, "pattern_id": label, "photo": os.path.basename(path), **details,
                         "capture_path": capture_path,
                         "kind": attempt.kind, "reason": attempt.reason or None, "measures": attempt.measures})
            print(f"\r  {n}/{len(photos)}", end="", flush=True)
    print()
    if args.json:
        import json
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(rows, f, indent=1, default=str)
        print(f"Wrote {len(rows)} photos to {args.json}")
    if each:
        print("\nkind             label  photo            sorted as  reason               " +
              " ".join(f"{m[:12]:>12}" for m in MEASURES))
        for kind, label, name, a in sorted(each, key=lambda e: (e[0], e[1] or 0, e[2])):
            vals = " ".join(f"{a.measures[m]:12.3f}" if isinstance(a.measures.get(m), (int, float)) else f"{'-':>12}"
                            for m in MEASURES)
            print(f"{kind:16} {label if label is not None else '-':>5}  {name:16} {a.kind:10} {a.reason or '':20} {vals}")

    print(f"\nLimits: blur {cdp_engine.MAX_PATTERN_BLUR_BLOCKS}, line {line}, half {args.half}\n")
    for kind in [k for k in KINDS if k in by_kind] + [k for k in by_kind if k not in KINDS]:
        attempts = by_kind[kind]
        outcome = Counter(a.kind for a in attempts)
        reasons = Counter(a.reason for a in attempts if a.reason)
        passed = outcome.get("pass", 0)
        print(f"{kind}: {len(attempts)} photos, passed {passed} ({passed / len(attempts):.0%})")
        print("  sorted as: " + ", ".join(f"{k} {v}" for k, v in outcome.most_common()))
        if reasons:
            print("  reasons:   " + ", ".join(f"{k} {v}" for k, v in reasons.most_common()))
        for m in MEASURES:
            print(f"  {m:20s} {spread([a.measures.get(m) for a in attempts])}")
        print()
    copies = [a for k, v in by_kind.items() if k not in ("original", "reprint") for a in v]
    if copies:
        accepted = sum(a.kind == "pass" for a in copies)
        print(f"Copies passed: {accepted} of {len(copies)}. Any copy passing is a failure of the target.")
    print_gate(rows)


if __name__ == "__main__":
    main()
