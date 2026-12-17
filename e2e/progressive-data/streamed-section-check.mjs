// Synthetic browser check of the session-local auto-expansion (E), against the isolated progressive lab only: `next dev`
// with no .env.local and placeholder Supabase settings, so nothing can reach a real database or model.
//
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=lab SUPABASE_SERVICE_ROLE_KEY=lab \
//     npx next dev -p 3197 &
//   LAB_URL=http://localhost:3197 node e2e/progressive-data/streamed-section-check.mjs
//
// The lab replays server-made frames through the panel's stream reader and waiting bubble, then shows the stored reply
// with the panel's own useStreamedSections. At 375 px and 1280 px, for the H1 replay and Stage 2a (done), and for the
// error and interrupted ends, it checks: live data appears; the same data is in the reply's supplementary section; that
// section opens by itself only right after this streamed turn; the owner can close it with the keyboard and it stays
// closed after a remount (as a history refresh does), and reopens only when the owner opens it; as after a reload it is
// closed; the stored text never changes; nothing overflows at 375 px; focus is never moved; an error or a disconnect
// leaves no reply and nothing open. Any request to another host, or to /api/, fails the run.
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const base = process.env.LAB_URL ?? "http://localhost:3197";
const out = path.resolve(import.meta.dirname, "../.e2e-local/streamed-section");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const report = [];
const section = page => page.locator(".assistant-message-assistant details.presentation-collapsible");
const isOpen = page => section(page).evaluate(el => el.open);
try {
  for (const width of [375, 1280]) {
    for (const scenario of ["", "stage2"]) {
      const page = await browser.newPage({ viewport: { width, height: 812 } });
      const foreign = [];
      page.on("request", r => { const u = new URL(r.url()); if (u.origin !== new URL(base).origin || u.pathname.startsWith("/api/")) foreign.push(r.url()); });
      // Every label the waiting bubble ever shows, recorded as it is painted.
      await page.addInitScript(() => {
        window.__live = new Set();
        // Each card's first line (its dataset label, as every component shows it first).
        new MutationObserver(() => document.querySelectorAll(".chat-provisional .presentation-surface")
          .forEach(el => { const t = el.innerText?.split("\n").map(x => x.trim()).find(Boolean); if (t) window.__live.add(t); })).observe(document, { subtree: true, childList: true, characterData: true });
      });
      await page.goto(`${base}/lab/progressive?pace=150${scenario ? `&scenario=${scenario}` : ""}`);
      const name = `${scenario || "h1"}@${width}`;
      // Live data appears while waiting.
      await page.locator(".chat-provisional .presentation-surface").first().waitFor({ timeout: 30000 });
      await page.locator('[role="log"][data-state="done"]').waitFor({ timeout: 30000 });
      const live = await page.evaluate(() => [...window.__live]);
      const focusAtEnd = await page.evaluate(() => document.activeElement?.tagName);
      // The same data is kept in the reply's supplementary section, which starts open in this session.
      assert.equal(await section(page).count(), 1, `${name}: one supplementary section`);
      assert.equal(await isOpen(page), true, `${name}: opens by itself after the streamed turn`);
      const kept = await section(page).innerText();
      const reply = await page.locator(".assistant-message-assistant").innerText();
      const shownLive = live.map(t => t.trim()).filter(Boolean);
      assert.ok(shownLive.length > 1, `${name}: live data appeared (${shownLive.length} labels)`);
      // Each label shown live is kept in the reply (bound in the answer or in the section); some are in the section.
      for (const t of shownLive) assert.ok(reply.includes(t.slice(0, 40)), `${name}: "${t.slice(0, 40)}" kept in the reply`);
      assert.ok(shownLive.some(t => kept.includes(t.slice(0, 40))), `${name}: data shown live is in the section`);
      assert.equal(focusAtEnd, "BODY", `${name}: focus not moved`);
      const stored = await page.getByTestId("stored-text").textContent();
      // 375 px: nothing overflows with the section open.
      const overflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `${name}: no horizontal overflow (${overflow}px)`);
      await page.screenshot({ path: path.join(out, `${name}-open.png`), fullPage: true });
      // Keyboard: the summary takes focus and Enter closes it; a remount keeps the owner's choice.
      const summary = section(page).locator("summary");
      await summary.focus();
      assert.equal(await page.evaluate(() => document.activeElement?.tagName), "SUMMARY", `${name}: summary focusable`);
      const name_ = await summary.evaluate(el => el.textContent);
      assert.ok(name_ && name_.trim().length > 0, `${name}: summary has an accessible name`);
      await page.keyboard.press("Enter");
      assert.equal(await isOpen(page), false, `${name}: the owner closes it`);
      await page.getByTestId("remount").click();
      assert.equal(await isOpen(page), false, `${name}: stays closed after a remount (owner's choice)`);
      await section(page).locator("summary").focus();
      await page.keyboard.press(" ");
      assert.equal(await isOpen(page), true, `${name}: the owner opens it again (Space)`);
      await page.getByTestId("remount").click();
      assert.equal(await isOpen(page), true, `${name}: stays open after a remount (owner's choice)`);
      // As after a reload or in history: closed, as stored.
      await page.getByTestId("as-reload").click();
      assert.equal(await isOpen(page), false, `${name}: closed as after a reload`);
      assert.equal(await page.getByTestId("stored-text").textContent(), stored, `${name}: stored text unchanged`);
      await page.screenshot({ path: path.join(out, `${name}-reload.png`), fullPage: true });
      assert.deepEqual(foreign, [], `${name}: no request outside the lab`);
      report.push({ name, live: shownLive.length, opened: true, closedByOwner: true, keptOnRemount: true, reloadClosed: true, overflow, focusAtEnd });
      await page.close();
    }
    for (const end of ["error", "interrupted"]) {
      const page = await browser.newPage({ viewport: { width, height: 812 } });
      await page.goto(`${base}/lab/progressive?pace=100&scenario=${end}`);
      await page.locator(".chat-provisional .presentation-surface").first().waitFor({ timeout: 30000 });
      await page.locator(`[role="log"][data-state="${end}"]`).waitFor({ timeout: 30000 });
      assert.equal(await page.locator(".assistant-message-assistant").count(), 0, `${end}@${width}: no reply`);
      assert.equal(await page.locator(".chat-provisional").count(), 0, `${end}@${width}: provisional cleared`);
      assert.equal(await page.locator("details.presentation-collapsible[open]").count(), 0, `${end}@${width}: nothing open`);
      report.push({ name: `${end}@${width}`, reply: false, provisionalCleared: true });
      await page.close();
    }
  }
  console.log(JSON.stringify(report, null, 1));
  console.log(`PASS · ${report.length} runs · screenshots in ${out}`);
} finally {
  await browser.close();
}
