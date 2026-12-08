"""Judge calibration from human labels (free). Usage:
  python3 benchmark/research/calibration.py <aib-human-labels.json> <review-items.json> [...]
Pairs each human label (pass/fail; "unsure" excluded) with the judge's decision on the same requirement, and reports
raw agreement, Cohen's kappa, false passes / false fails, overall and per subsystem and for critical requirements.
Thresholds (pre-registered, docs/research/methodology.md): kappa >= 0.6 calibrated; < 0.4 judged scores are not used."""
import json, sys, collections, math
labels = {l["key"]: l for l in json.load(open(sys.argv[1]))}
items = [i for f in sys.argv[2:] for i in json.load(open(f))]
def key(it, i):  # must match build-review-pack.py
    return "|".join(str(it.get(k, "")) for k in ("experiment", "runId", "caseId", "scenarioId", "attempt", "repeat", "turn", "requirementId", "block"))
pairs = collections.defaultdict(list)
for f in sys.argv[2:]:
    for i, it in enumerate(json.load(open(f))):
        l = labels.get(key(it, i) + f"|{i}")
        j = (it.get("judge") or {}).get("decision")
        if not l or l["decision"] == "unsure" or j not in ("pass", "fail"): continue
        for group in ("all", it.get("subsystem", "?"), "critical" if it.get("critical") else "non-critical"):
            pairs[group].append((l["decision"], j))
def kappa(p):
    n = len(p); agree = sum(a == b for a, b in p) / n
    pa = sum(a == "pass" for a, _ in p) / n; pb = sum(b == "pass" for _, b in p) / n
    pe = pa * pb + (1 - pa) * (1 - pb)
    return agree, (None if pe == 1 else (agree - pe) / (1 - pe))
def wilson(k, n, z=1.96):
    if not n: return None
    p = k / n; d = 1 + z * z / n; c = p + z * z / (2 * n); r = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return round((c - r) / d, 3), round((c + r) / d, 3)
for group, p in sorted(pairs.items(), key=lambda x: (x[0] != "all", x[0])):
    agree, k = kappa(p)
    fp = sum(h == "fail" and j == "pass" for h, j in p); ff = sum(h == "pass" and j == "fail" for h, j in p)
    print(f"{group:14} n={len(p):3} agreement={agree:.2f} {wilson(sum(a == b for a, b in p), len(p))} kappa={'n/a' if k is None else f'{k:.2f}'} judge_false_pass={fp} judge_false_fail={ff}")
