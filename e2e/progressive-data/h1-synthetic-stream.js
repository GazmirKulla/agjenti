// H1 · Synthetic data-event harness (DevTools Console). Zero model calls, zero server writes: while installed, every
// POST to /api/business-assistant is answered inside this tab and never leaves the browser. A reload removes it.
// Progressive rendering, Stage 1 closure (docs/research/progressive-tool-results-stage2-spec.md, Part A). Its bytes are
// checked against the real decoder, reader and validator by src/lib/business-assistant/progressive-harness.test.ts.
// Isolated by default: it installs only on a local host (next dev, the lab). On any other host it refuses unless
// `window.__h1AllowHost = true` is set first, an explicit owner decision for a manual check in a real panel.
(() => {
  const local = typeof location === "undefined" || ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  if (!local && !(typeof window !== "undefined" && window.__h1AllowHost === true)) {
    console.warn("[H1] not installed: this host is not local. Use the lab (/lab/progressive) or set window.__h1AllowHost = true deliberately.");
    return;
  }
  const HOLD_MS = 60000; // how long the waiting bubble stays open after the last unit (inspect layout, VoiceOver)
  const B = "00000000-0000-4000-8000-000000000000";
  const prov = (reader, extra = {}) => ({ reader, businessId: B, generatedAt: new Date().toISOString(), partial: false, synthetic: true, ...extra });
  const unit = (id, dataset, component) => ({ unit: id, surface: { type: "surface", version: 2, root: "read_unit",
    components: [{ id: "read_unit", type: "stack", direction: "vertical", children: ["ru_1"] }, { id: "ru_1", data: id, ...component }], data: { [id]: dataset } } });
  const units = [
    unit("syn_orders_count", { shape: "scalar", provenance: prov("assistant.reader.analytics"), label: "SINTETIKE · Porositë, këtë muaj deri tani", unit: "count", value: 128 },
      { type: "metric", delta: false }),
    unit("syn_top_products", { shape: "records", provenance: prov("assistant.reader.analytics"), label: "SINTETIKE · Produktet më të porositura, këtë muaj", entity: "product", total: 6,
      fields: [{ key: "product", label: "Produkti", type: "text" }, { key: "units", label: "Njësi", type: "count" }],
      rows: ["Fustan liri me mëngë të gjata, ngjyrë ulliri", "Këmishë pambuku", "Xhaketë dimri e gjatë me kapuç", "Shall leshi", "Çantë lëkure", "Rrip"]
        .map((p, i) => ({ handle: `r${i + 1}`, id: `00000000-0000-4000-8000-00000000000${i + 1}`, values: { product: p, units: 40 - i * 5 } })) },
      { type: "table", fields: ["product", "units"] }),
    unit("syn_follow_ups", { shape: "distribution", provenance: prov("assistant.reader.follow_up", { partial: true }), label: "SINTETIKE · Punët për t’u ndjekur sipas llojit",
      parts: [{ key: "k1", label: "Propozim i pambyllur", tone: "accent", value: 5 }, { key: "k2", label: "Pyetje të klientëve", tone: "warning", value: 3 }] },
      { type: "status" }),
    unit("syn_finding_support", { shape: "scalar", provenance: prov("assistant.reader.discovery", { partial: true, evidence: "ai_interpretation" }),
      label: "SINTETIKE · Zbulim nga bisedat · 9 dhjetor 2026: Klientët pyesin për kohën e dorëzimit. · klientë që e mbështesin, të paktën", unit: "count", value: 4,
      note: "Klientë që shkruan në atë lexim: 30. Citime kundër: 1. Disa citime nuk kanë klient të identifikuar, ndaj mund të jenë më shumë." },
      { type: "metric", delta: false }),
  ];
  let seq = 0;
  const frame = (type, payload) => `event: ${type}\nid: ${++seq}\ndata: ${JSON.stringify({ v: 1, ...payload })}\n\n`;
  // [delay ms, frame]: statuses, then a unit every ~2 s, then the hold, then a terminal error (clears the bubble).
  const script = () => { seq = 0; return [
    [0, frame("ready", { protocol: 1 })], [100, frame("status", { stage: "begun" })], [100, frame("status", { stage: "model" })],
    [1500, frame("status", { stage: "search", reader: "analytics" })], [300, frame("data", units[0])], [100, frame("status", { stage: "model" })],
    [2000, frame("status", { stage: "search", reader: "analytics" })], [300, frame("data", units[1])], [100, frame("status", { stage: "model" })],
    [2000, frame("status", { stage: "search", reader: "follow_up" })], [300, frame("data", units[2])],
    [1500, frame("status", { stage: "search", reader: "discovery" })], [300, frame("data", units[3])], [100, frame("status", { stage: "model" })],
    [HOLD_MS, frame("error", { status: 503, body: { error: "Provë sintetike në shfletues: asnjë kërkesë nuk u dërgua te serveri." } })],
  ]; };
  window.__h1 = { units, script, frame };
  if (typeof window.fetch !== "function" || window.__h1Installed) return;
  window.__h1Installed = true;
  const real = window.fetch;
  window.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!url.includes("/api/business-assistant") || method === "GET") return real(input, init);
    const accept = new Headers(init.headers ?? {}).get("Accept") ?? "";
    console.info("[H1] intercepted, not sent:", method, url);
    if (!accept.includes("text/event-stream"))
      return new Response(JSON.stringify({ error: "Provë sintetike: kjo kërkesë nuk u dërgua." }), { status: 503, headers: { "Content-Type": "application/json" } });
    const enc = new TextEncoder();
    const body = new ReadableStream({ async start(c) {
      for (const [wait, f] of script()) { await new Promise(r => setTimeout(r, wait)); c.enqueue(enc.encode(f)); }
      c.close();
    } });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
  };
  console.info("[H1] installed: the next message you send is answered by a synthetic stream in this tab only.");
})();
