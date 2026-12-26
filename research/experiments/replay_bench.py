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
"""
import argparse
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
import scan_decision  # noqa: E402

KINDS = ("original", "counterfeit", "copy_bw", "copy_colour", "copy_scan_print", "copy_screen", "reprint")
MEASURES = ("score", "chroma_separation", "pattern_blur_blocks", "pattern_fit", "px_per_cell", "unread",
            "tone_mid", "tone_light", "tone_light_grid", "pm_tone_highlight", "pm_edge_ratio", "pm_bleed", "pm_red_C",
            "tc_3", "tc_4", "tc_shape_6")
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
            details = {k: bench.get(k) for k in ("phone", "light", "note")}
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


def replay(path, line, scratch):
    # The engine writes its working images next to the scan; keep them out of the server's uploads.
    result = cdp_engine.verify_pattern(path, uploads_dir=scratch)
    attempt = scan_decision.assess(result)
    # One photo judged alone, as the bench does: does it pass, and if not, why.
    if attempt.kind == "pass" and (attempt.measures.get("score") or 0) < line:
        attempt.kind, attempt.reason = "label", scan_decision.PRINT_MISMATCH
    return attempt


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
    each, rows = [], []
    with tempfile.TemporaryDirectory(prefix="replay_bench_") as scratch:
        for n, (kind, label, path, details) in enumerate(photos, 1):
            try:
                attempt = replay(path, line, scratch)
            except Exception as exc:  # one bad file must not stop the run
                print(f"  {os.path.basename(path)}: engine error {exc!r}")
                continue
            by_kind[kind].append(attempt)
            if args.each:
                each.append((kind, label, os.path.basename(path), attempt))
            rows.append({"truth": kind, "pattern_id": label, "photo": os.path.basename(path), **details,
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


if __name__ == "__main__":
    main()
