"""Which measures tell an original print from a copy, judged on labels the rule never saw.

Input: the JSON that replay_bench.py --json writes (one row per bench photo: truth, label, phone,
light, note, how the scan decision sorted it, and every measure). Output: a report, nothing else. No
line found here is used anywhere until someone deliberately puts it in the scan decision.

How it judges
  - Photos the engine sent back as photo problems (dark, soft, no label) are counted and left out:
    no print measure is fair on them.
  - Labels, not photos, are split into a training half and a test half (by label id, or at random
    with --seed). Every choice - which way a measure points, where its line sits, how measures are
    combined - is made on the training half only. The test half is read once, at the end.
  - A line is placed so that at most --frr of the training originals fall on the copy side (a real
    shopper should rarely be told a real label looks copied); among such lines, the one that lets
    the fewest training copies through.
  - Reported per signal and per combination: AUC on training, then on unseen labels FAR (copies
    accepted as originals) and FRR (originals rejected), with counts, and the honest upper bound on
    FAR when no copy got through (rule of three: 3 / copies tested).
  - FAR and FRR are broken down by phone, light, copy type and printer. The printer is read from the
    bench note ("printer=..."); when the note doesn't say, it is reported as "not recorded".

Run:  python signal_report.py bench.json [--frr 0.05] [--seed N] [--top 6] [--out report.md]
"""
import argparse
import json
import math
import random
import re
from collections import defaultdict
from itertools import combinations

ORIGINAL = "original"
SKIP_TRUTHS = ("reprint", "unknown")      # neither right nor wrong to pass
NOT_PRINT = ("photo",)                    # scan decision kinds that say nothing about the print
TEXT_KEYS = ("cells", "grid_status", "engine_verdict")


def load(path: str) -> list:
    rows = json.load(open(path, encoding="utf-8"))
    out = []
    for r in rows:
        if r.get("truth") in SKIP_TRUTHS:
            continue
        r = dict(r)
        r["is_copy"] = r["truth"] != ORIGINAL
        note = r.get("note") or ""
        m = re.search(r"printer\s*=\s*([^;,]+)", note, re.I)
        r["printer"] = m.group(1).strip() if m else "not recorded"
        m = re.search(r"copier\s*=\s*([^;,]+)", note, re.I)
        r["copier"] = m.group(1).strip() if m else "not recorded"
        out.append(r)
    return out


def split(rows: list, seed) -> tuple:
    labels = sorted({r["pattern_id"] for r in rows if r.get("pattern_id") is not None})
    if seed is None:
        train = {l for l in labels if l % 2 == 0}
    else:
        rng = random.Random(seed)
        shuffled = labels[:]
        rng.shuffle(shuffled)
        train = set(shuffled[:len(shuffled) // 2])
    # A photo whose label is unknown can't be placed by label: it goes to the test half, never training.
    return ([r for r in rows if r.get("pattern_id") in train],
            [r for r in rows if r.get("pattern_id") not in train])


def numeric_keys(rows: list, min_share: float = 0.8) -> list:
    counts = defaultdict(int)
    for r in rows:
        for k, v in (r.get("measures") or {}).items():
            if k not in TEXT_KEYS and isinstance(v, (int, float)) and not isinstance(v, bool):
                counts[k] += 1
    return sorted(k for k, n in counts.items() if n >= min_share * len(rows))


def auc(orig: list, copy: list) -> float:
    """Chance a copy scores higher than an original (0.5 = no separation)."""
    if not orig or not copy:
        return float("nan")
    wins = sum((c > o) + 0.5 * (c == o) for c in copy for o in orig)
    return wins / (len(orig) * len(copy))


def value(r: dict, key: str):
    v = (r.get("measures") or {}).get(key)
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None


class Rule:
    """One measure, or a combination, with a direction and a line, all fitted on training rows."""

    def __init__(self, keys: tuple, train: list, frr: float):
        self.keys = keys
        usable = [r for r in train if all(value(r, k) is not None for k in keys)]
        self.stats = {}
        for k in keys:
            vals = [value(r, k) for r in usable]
            mean = sum(vals) / len(vals)
            sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / max(len(vals) - 1, 1)) or 1.0
            o = [value(r, k) for r in usable if not r["is_copy"]]
            c = [value(r, k) for r in usable if r["is_copy"]]
            self.stats[k] = (mean, sd, 1 if auc(o, c) >= 0.5 else -1)      # +1: copies run higher
        scores_o = [self.score(r) for r in usable if not r["is_copy"]]
        scores_c = [self.score(r) for r in usable if r["is_copy"]]
        self.train_auc = auc(scores_o, scores_c)
        self.n_train = (len(scores_o), len(scores_c))
        self.line = self._place(scores_o, scores_c, frr)

    def score(self, r: dict):
        """Higher looks more like a copy."""
        vals = [value(r, k) for k in self.keys]
        if any(v is None for v in vals):
            return None
        return sum(s * (v - m) / sd for v, (m, sd, s) in zip(vals, (self.stats[k] for k in self.keys))) / len(self.keys)

    @staticmethod
    def _place(o: list, c: list, frr: float):
        if not o or not c:
            return None
        best = None
        for line in sorted(set(o + c)) + [max(o + c) + 1e-9]:
            rejected = sum(v >= line for v in o) / len(o)                  # originals on the copy side
            if rejected > frr:
                continue
            accepted = sum(v < line for v in c) / len(c)
            if best is None or accepted < best[0]:
                best = (accepted, line)
        return best[1] if best else None

    def judge(self, rows: list) -> dict:
        o = [s for s in (self.score(r) for r in rows if not r["is_copy"]) if s is not None]
        c = [s for s in (self.score(r) for r in rows if r["is_copy"]) if s is not None]
        if self.line is None:
            return {"n_orig": len(o), "n_copy": len(c), "far": None, "frr": None}
        fa = sum(v < self.line for v in c)
        fr = sum(v >= self.line for v in o)
        return {"n_orig": len(o), "n_copy": len(c), "fa": fa, "fr": fr,
                "far": fa / len(c) if c else None, "frr": fr / len(o) if o else None,
                "far_bound": (3 / len(c) if c and fa == 0 else None)}


def pct(x) -> str:
    return "-" if x is None else f"{100 * x:.0f} %"


def describe(res: dict) -> str:
    far = f"{res.get('fa', 0)}/{res['n_copy']} ({pct(res['far'])})" if res["far"] is not None else "-"
    frr = f"{res.get('fr', 0)}/{res['n_orig']} ({pct(res['frr'])})" if res["frr"] is not None else "-"
    bound = f", FAR < {pct(res['far_bound'])} at 95 %" if res.get("far_bound") else ""
    return f"FAR {far}, FRR {frr}{bound}"


def breakdown(rule: Rule, rows: list, field: str) -> list:
    groups = defaultdict(list)
    for r in rows:
        groups[str(r.get(field) or "not recorded")].append(r)
    out = []
    for name in sorted(groups):
        part = groups[name]
        res = rule.judge(part)
        out.append(f"| {field} | {name} | {res['n_orig']} | {res['n_copy']} | "
                   f"{pct(res['frr']) if res['n_orig'] else '-'} | {pct(res['far']) if res['n_copy'] else '-'} |")
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("bench_json")
    ap.add_argument("--frr", type=float, default=0.05, help="most training originals a line may reject")
    ap.add_argument("--seed", type=int, help="split labels at random with this seed (default: even/odd label id)")
    ap.add_argument("--top", type=int, default=6, help="how many single signals to combine")
    ap.add_argument("--out", help="write the report here as well")
    ap.add_argument("--all", action="store_true",
                    help="judge every photo with a print reading, not only those today's rules let through")
    args = ap.parse_args()

    rows = load(args.bench_json)
    skipped = [r for r in rows if r.get("kind") in NOT_PRINT]
    rows = [r for r in rows if r.get("kind") not in NOT_PRINT]
    caught = [r for r in rows if r["is_copy"] and r.get("kind") != "pass"]
    lost = [r for r in rows if not r["is_copy"] and r.get("kind") != "pass"]
    if not args.all:
        # The question that matters: among photos today's rules accept, can a signal turn copies away
        # without turning originals away? Copies the rules already stop need no new signal.
        rows = [r for r in rows if r.get("kind") == "pass"]
    train, test = split(rows, args.seed)
    keys = numeric_keys(rows)
    lines = ["# Signal report", "",
             f"Today's rules already stop {len(caught)} of {len(caught) + sum(r['is_copy'] for r in rows if r.get('kind') == 'pass')} "
             f"copy photos and turn away {len(lost)} original photos on the print or colours. "
             + ("Judged below: every photo with a print reading. " if args.all else
                "Judged below: only the photos today's rules let through. "),
             f"Photos: {len(rows) + len(skipped)} ({len(skipped)} left out as photo problems). "
             f"Training: {sum(not r['is_copy'] for r in train)} originals, {sum(r['is_copy'] for r in train)} copies "
             f"on {len({r['pattern_id'] for r in train})} labels. Test (unseen labels): "
             f"{sum(not r['is_copy'] for r in test)} originals, {sum(r['is_copy'] for r in test)} copies on "
             f"{len({r['pattern_id'] for r in test})} labels. Lines placed for training FRR at most {pct(args.frr)}.", ""]
    if not train or not test or not any(r["is_copy"] for r in train) or all(r["is_copy"] for r in train):
        lines.append("Not enough labelled photos on both sides of the split to judge anything.")
        print("\n".join(lines))
        return

    singles = sorted((Rule((k,), train, args.frr) for k in keys),
                     key=lambda r: -abs(r.train_auc - 0.5) if not math.isnan(r.train_auc) else 0)
    lines += ["## Single signals", "",
              "| Signal | Copies run | Training AUC | Unseen labels |", "|---|---|---|---|"]
    for rule in singles:
        k = rule.keys[0]
        way = "higher" if rule.stats[k][2] > 0 else "lower"
        lines.append(f"| {k} | {way} | {rule.train_auc:.2f} | {describe(rule.judge(test))} |")
    top = [r.keys[0] for r in singles[:args.top]]
    combos = [Rule(c, train, args.frr) for n in (2, 3) for c in combinations(top, n)]
    combos.sort(key=lambda r: -r.train_auc)
    lines += ["", f"## Combinations of the {len(top)} strongest (z-scores added, direction from training)", "",
              "| Signals | Training AUC | Unseen labels |", "|---|---|---|"]
    for rule in combos[:10]:
        lines.append(f"| {' + '.join(rule.keys)} | {rule.train_auc:.2f} | {describe(rule.judge(test))} |")
    best = max(singles[:1] + combos[:1], key=lambda r: r.train_auc)
    lines += ["", f"## By group, for the rule strongest on training ({' + '.join(best.keys)}), unseen labels", "",
              "| Group | Value | Originals | Copies | FRR | FAR |", "|---|---|---|---|---|---|"]
    for field in ("phone", "light", "truth", "printer", "copier"):
        lines += breakdown(best, test, field)
    lines += ["", "Read this with care: with few labels a line that looks perfect can fail on the next copier. "
              "Nothing here is used by the live scanner."]
    text = "\n".join(lines)
    print(text)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            f.write(text + "\n")


if __name__ == "__main__":
    main()
