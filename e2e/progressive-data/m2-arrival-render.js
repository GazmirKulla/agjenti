// M2 · Arrival and render timing (DevTools Console, before sending; a reload removes it). Reads only; changes nothing.
(() => {
  if (window.__pvdInstalled) return; window.__pvdInstalled = true;
  const log = (window.__pvd = []); let t0 = null, units = 0, typing = false; const real = window.fetch;
  const mark = (type, extra = {}) => { if (t0 !== null) log.push({ type, ms: Math.round(performance.now() - t0), ...extra }); };
  new MutationObserver(() => {
    const n = document.querySelectorAll(".chat-provisional .presentation-surface").length;
    if (n > units) { units = n; requestAnimationFrame(() => mark("unit_painted", { n })); }
    const now = !!document.querySelector(".chat-typing");
    if (typing && !now) requestAnimationFrame(() => mark("answer_painted"));
    typing = now;
  }).observe(document.body, { childList: true, subtree: true });
  window.fetch = async (input, init = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    const plan = url.includes("/api/business-assistant") && (init.method ?? "GET").toUpperCase() === "POST";
    if (plan) { t0 = performance.now(); units = 0; log.length = 0; }
    const r = await real(input, init);
    if (!plan || !(r.headers.get("content-type") || "").startsWith("text/event-stream")) return r;
    mark("headers");
    const [mine, theirs] = r.body.tee();
    (async () => {
      const rd = mine.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        let chunk; try { chunk = await rd.read(); } catch { mark("stream_broken"); break; }
        if (chunk.done) { mark("stream_end"); break; }
        buf += dec.decode(chunk.value, { stream: true }); let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const ev = buf.slice(0, i); buf = buf.slice(i + 2);
          const type = (ev.match(/^event: (.*)$/m) || [])[1];
          if (type) mark(type, { bytes: ev.length });
        }
      }
      setTimeout(() => console.table(window.__pvd), 800);
    })();
    return new Response(theirs, { status: r.status, statusText: r.statusText, headers: r.headers });
  };
  console.info("[M2] installed: send one message, then read console.table(window.__pvd).");
})();
