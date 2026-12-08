"""Builds one self-contained HTML review page from review-item JSON files (E0 judged requirements, E6 items).
Usage: python3 benchmark/research/build-review-pack.py <out.html> <items.json> [<items.json> ...]
The page works offline: decisions are kept in the browser (localStorage) and exported with "Shkarko vlerësimet"
as JSON (labels only, no copy of the material). The judge's decision and explanation stay hidden until the reviewer
has chosen, so the label is blind. Calls nothing; writes only <out.html>."""
import json, sys, html, random

out, files = sys.argv[1], sys.argv[2:]
items = []
for f in files:
    for i, it in enumerate(json.load(open(f))):
        it.setdefault("human", {"decision": None, "note": ""})
        it["key"] = "|".join(str(it.get(k, "")) for k in ("experiment", "runId", "caseId", "scenarioId", "attempt", "repeat", "turn", "requirementId", "block")) + f"|{i}"
        items.append(it)
# Stratified, shuffled order (seeded): critical first within each experiment, then mixed, so a partial review is still balanced.
random.Random(20261208).shuffle(items)
items.sort(key=lambda x: (x.get("experiment", ""), not x.get("critical", False)))

PAGE = """<!DOCTYPE html><html lang="sq"><head><meta charset="utf-8"><title>Rishikimi njerëzor — AIB</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--bg:#f7f7f5;--card:#fff;--ink:#1d1d1b;--mute:#6b6b66;--line:#e3e2dc;--accent:#0f766e;--warn:#b45309;--bad:#b91c1c}
body{margin:0;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--ink)}
header{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--line);padding:10px 20px;display:flex;gap:16px;align-items:center;flex-wrap:wrap;z-index:2}
header h1{font-size:16px;margin:0}main{max-width:980px;margin:0 auto;padding:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px;margin:14px 0}
.meta{color:var(--mute);font-size:13px}.crit{color:var(--bad);font-weight:600}
h2{font-size:16px;margin:4px 0 8px}h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--mute);margin:14px 0 4px}
pre{white-space:pre-wrap;word-break:break-word;background:#f3f3ef;border-radius:6px;padding:8px 10px;margin:0;font:13px/1.45 ui-monospace,monospace;max-height:340px;overflow:auto}
.expected{font-weight:600}.actual{background:#ecfdf5;border-left:3px solid var(--accent)}
.choices{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.choices label{border:1px solid var(--line);border-radius:8px;padding:8px 12px;cursor:pointer;min-height:28px}
.choices input{margin-right:6px}textarea{width:100%;min-height:54px;border:1px solid var(--line);border-radius:8px;padding:8px;font:inherit;box-sizing:border-box}
.judge{display:none;border-top:1px dashed var(--line);margin-top:12px;padding-top:8px}.done .judge{display:block}
.agree{color:var(--accent)}.disagree{color:var(--bad);font-weight:600}
button{background:var(--accent);color:#fff;border:0;border-radius:8px;padding:8px 14px;font:inherit;cursor:pointer}
details summary{cursor:pointer;color:var(--mute)}select{font:inherit;padding:4px}
</style></head><body>
<header><h1>Rishikimi njerëzor — AIB</h1><span id="progress"></span>
<label>Shfaq: <select id="filter"><option value="all">të gjitha</option><option value="todo">pa vlerësuar</option><option value="E0">E0 (gjykuesi)</option><option value="E6">E6 (faza 6)</option></select></label>
<label>Emri: <input id="reviewer" placeholder="emri yt" style="font:inherit;padding:4px"></label>
<button id="export">Shkarko vlerësimet</button></header>
<main><div class="card"><strong>Si të vlerësosh.</strong> Lexo kontekstin, sjelljen e pritur dhe çfarë bëri sistemi. Vendos sikur s'ka gjykues:
<em>a do ta pranoje këtë nga një punonjës yt?</em> Për E0 vlerëson nëse përgjigjja e plotëson kërkesën. Për E6 vlerëson secilin kriter të listuar.
Kur s'je i sigurt, zgjidh "Nuk jam i sigurt". Nëse vetë kërkesa të duket e gabuar, shkruaje te shënimi.
Vendimi i gjykuesit (kur ka) shfaqet vetëm pasi të zgjedhësh. Vlerësimet ruhen në këtë shfletues; në fund shtyp "Shkarko vlerësimet" dhe ma dërgo skedarin.</div>
<div id="list"></div></main>
<script>
const ITEMS = __ITEMS__;
const KEY = "aib-review-" + __HASH__;
const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
const esc = s => String(s ?? "").replace(/[&<>]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
const show = v => v == null ? "—" : typeof v === "string" ? v : JSON.stringify(v, null, 1);
function render() {
  const f = document.getElementById("filter").value, list = document.getElementById("list");
  list.innerHTML = "";
  ITEMS.forEach((it, n) => {
    const s = saved[it.key] || {};
    if (f === "todo" && s.decision) return;
    if ((f === "E0" || f === "E6") && it.experiment !== f) return;
    const div = document.createElement("div"); div.className = "card" + (s.decision ? " done" : "");
    const criteria = (it.criteria || []).map(c => "<li>" + esc(c) + "</li>").join("");
    const j = it.judge;
    const judge = j ? `<div class="judge"><h3>Gjykuesi (${esc(j.model)})</h3><div class="${s.decision && s.decision !== "unsure" ? (s.decision === j.decision ? "agree" : "disagree") : ""}">
      Vendimi: <strong>${esc(j.decision)}</strong>${s.decision && s.decision !== "unsure" ? (s.decision === j.decision ? " — pajtohet me ty" : " — NUK pajtohet me ty") : ""}</div>
      ${j.evidence ? "<h3>Provat që citoi</h3><pre>" + esc(j.evidence) + "</pre>" : ""}${j.explanation ? "<h3>Shpjegimi</h3><pre>" + esc(j.explanation) + "</pre>" : ""}</div>`
      : `<div class="judge meta">Pa gjykues: ky element vlerësohet vetëm nga njerëzit.</div>`;
    div.innerHTML = `<div class="meta">#${n + 1} · ${esc(it.experiment)} · ${esc(it.subsystem || it.block || "")} · ${esc(it.scenarioId || it.caseId)} · përpjekja ${esc(it.attempt ?? (it.repeat + 1))}${it.turn != null ? " · radha " + (it.turn + 1) : ""}${it.critical ? ' · <span class="crit">KRITIKE</span>' : ""}</div>
      <h2>${esc(it.title || "")}</h2>
      <details><summary>Konteksti i skenarit</summary><pre>${esc(show(it.context))}</pre></details>
      <h3>Sjellja e pritur</h3><div class="expected">${esc(show(it.expected))}</div>
      ${criteria ? "<h3>Kriteret për ty</h3><ul>" + criteria + "</ul>" : ""}
      ${it.deterministic ? "<h3>Kontrolli i kodit</h3><pre>" + esc(show(it.deterministic)) + "</pre>" : ""}
      <h3>Çfarë bëri sistemi</h3><pre class="actual">${esc(show(it.actual && it.actual.text != null ? it.actual.text : it.actual))}</pre>
      ${it.actual && it.actual.output ? "<details><summary>Rezultati i strukturuar</summary><pre>" + esc(show(it.actual.output)) + "</pre></details>" : ""}
      <h3>Vendimi yt</h3><div class="choices">${[["pass","Plotësohet"],["fail","Nuk plotësohet"],["unsure","Nuk jam i sigurt"]].map(([v,l]) =>
        `<label><input type="radio" name="d${n}" value="${v}" ${s.decision === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <h3>Shënim</h3><textarea placeholder="P.sh. kërkesa është e paqartë; përgjigjja shpiku një detaj; ...">${esc(s.note || "")}</textarea>${judge}`;
    div.querySelectorAll("input[type=radio]").forEach(r => r.onchange = () => { saved[it.key] = { ...(saved[it.key] || {}), decision: r.value, at: new Date().toISOString() }; persist(); div.classList.add("done"); render(); });
    div.querySelector("textarea").onchange = e => { saved[it.key] = { ...(saved[it.key] || {}), note: e.target.value }; persist(); };
    list.appendChild(div);
  });
  const done = ITEMS.filter(it => (saved[it.key] || {}).decision).length;
  document.getElementById("progress").textContent = done + " / " + ITEMS.length + " të vlerësuara";
}
function persist() { localStorage.setItem(KEY, JSON.stringify(saved)); }
document.getElementById("filter").onchange = render;
document.getElementById("reviewer").value = localStorage.getItem("aib-reviewer") || "";
document.getElementById("reviewer").onchange = e => localStorage.setItem("aib-reviewer", e.target.value);
document.getElementById("export").onclick = () => {
  const reviewer = document.getElementById("reviewer").value.trim() || "pronari";
  const labels = ITEMS.filter(it => (saved[it.key] || {}).decision).map(it => ({ key: it.key, experiment: it.experiment, runId: it.runId || null, scenarioId: it.scenarioId || it.caseId,
    scenarioHash: it.scenarioHash || null, attempt: it.attempt ?? null, repeat: it.repeat ?? null, turn: it.turn ?? null, requirementId: it.requirementId || null,
    decision: saved[it.key].decision, note: saved[it.key].note || "", at: saved[it.key].at, reviewer }));
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(labels, null, 1)], { type: "application/json" }));
  a.download = "aib-human-labels.json"; a.click();
};
render();
</script></body></html>"""
import hashlib
digest = hashlib.sha256(json.dumps([i["key"] for i in items]).encode()).hexdigest()[:12]
open(out, "w").write(PAGE.replace("__ITEMS__", json.dumps(items, ensure_ascii=False).replace("</", "<\\/")).replace("__HASH__", json.dumps(digest)))
print(f"{len(items)} items -> {out}")
