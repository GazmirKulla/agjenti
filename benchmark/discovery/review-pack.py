"""Export discovery live runs as a sheet for independent human review (P3-R2 step 6).

Usage: python3 benchmark/discovery/review-pack.py <reports dir> [out.csv]

One row per shown finding, and per observation the verifier rejected (runs from pipeline attention-findings-2 on; v1
reports only have shown findings). The reviewer fills the last four columns without seeing the scorer's match, so
the review is independent of the case truth and of the verifier:
  reviewer_supported  do the quotes show what the statement says (yes / partly / no)
  reviewer_material   should the owner see this (yes / no)
  reviewer_relation   is the record relation right (yes / no / n/a)
  reviewer_notes
The scorer's columns (matched, verifier) come last and should be hidden while reviewing.
"""
import csv
import json
import sys
from pathlib import Path

root = Path(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else root / "review-pack.csv"
fields = ["row", "run", "dataset", "case", "kind", "level", "statement", "quotes", "relation", "materiality",
          "reviewer_supported", "reviewer_material", "reviewer_relation", "reviewer_notes", "scorer_matched", "verifier"]
rows = []
for report in sorted(root.rglob("run.json")):
    data = json.loads(report.read_text())
    run = report.parent.parent.name + "/" + report.parent.name
    for result in data["results"]:
        if "output" not in result:
            continue
        policy = result["scores"][2]
        materiality = result.get("materiality") or []
        shown = [s for s in policy["findings"] if s["shown"] and result["output"]["findings"][s["index"]]["level"] != "recommendation"]
        for n, s in enumerate(shown):
            f = result["output"]["findings"][s["index"]]
            rel = f.get("records")
            rows.append({"run": run, "dataset": result.get("dataset", "v1"), "case": result["caseId"], "kind": "shown", "level": f["level"],
                         "statement": f["statement"], "quotes": " | ".join(c["quote"] for c in f["citations"]),
                         "relation": f"{rel.get('aspect', '')}/{rel['relation']} {' '.join(rel['refs'])}".strip() if rel else "",
                         "materiality": json.dumps(materiality[n], ensure_ascii=False) if n < len(materiality) else "",
                         "scorer_matched": s["matched"] or "", "verifier": "kept"})
        for r in result.get("rejected") or []:
            rows.append({"run": run, "dataset": result.get("dataset", "v1"), "case": result["caseId"], "kind": "rejected", "level": "",
                         "statement": r["statement"], "quotes": "", "relation": "", "materiality": "",
                         "scorer_matched": "", "verifier": r["reason"]})
for i, row in enumerate(rows, 1):
    row["row"] = i
with out.open("w", newline="") as handle:
    writer = csv.DictWriter(handle, fieldnames=fields)
    writer.writeheader()
    writer.writerows(rows)
print(f"{len(rows)} rows -> {out}")
