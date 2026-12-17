// Synthetic browser check of progressive verified data (Stage 1 closure; Stage 2 spec Part A), against the isolated
// lab only: `next dev` with no .env.local and placeholder Supabase settings, so nothing can reach a real database.
//
//   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:9 NEXT_PUBLIC_SUPABASE_ANON_KEY=lab SUPABASE_SERVICE_ROLE_KEY=lab \
//     npx next dev -p 3197 &
//   LAB_URL=http://localhost:3197 node e2e/progressive-data/lab-check.mjs
//
// Checks, at 375 px and at 1280 px: each unit appears while waiting, no surface is ever inside a status region, the
// status text is short and counts readings, nothing overflows horizontally, and the final reply carries the bound
// reading in the answer and the others in the supplementary section, with the stored text unchanged. Any request to a
// host other than the lab's fails the run. Screenshots go to e2e/.e2e-local/progressive-lab (git-ignored).
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const base = process.env.LAB_URL ?? "http://localhost:3197";
const out = path.resolve(import.meta.dirname, "../.e2e-local/progressive-lab");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const report = [];
try {
  for (const width of [375, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 812 } });
    const foreign = [];
    page.on("request", r => { if (new URL(r.url()).origin !== new URL(base).origin) foreign.push(r.url()); });
    // Watch the status region for the whole replay: record each text it ever had and whether a surface entered it.
    await page.addInitScript(() => {
      window.__lab = { statusTexts: [], surfaceInStatus: 0, maxStatusChars: 0 };
      new MutationObserver(() => {
        for (const s of document.querySelectorAll('[role="status"]')) {
          if (s.querySelector(".presentation-surface, table, svg")) window.__lab.surfaceInStatus++;
          const text = s.textContent.trim();
          window.__lab.maxStatusChars = Math.max(window.__lab.maxStatusChars, text.length);
          if (text && window.__lab.statusTexts.at(-1) !== text) window.__lab.statusTexts.push(text);
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(`${base}/lab/progressive?pace=700`);
    await page.locator(".chat-provisional .presentation-surface").nth(3).waitFor({ timeout: 30000 });
    const waiting = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      groupLive: document.querySelector(".chat-provisional")?.getAttribute("aria-live"),
      groupLabel: document.getElementById(document.querySelector(".chat-provisional")?.getAttribute("aria-labelledby") ?? "")?.textContent,
    }));
    const statusTree = await page.locator('.chat-typing[role="status"]').ariaSnapshot();
    await page.screenshot({ path: path.join(out, `waiting-${width}.png`), fullPage: true });
    await page.locator('[data-state="final"]').waitFor({ timeout: 30000 });
    const final = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      surfaces: document.querySelectorAll(".assistant-message-assistant .presentation-surface").length,
      section: [...document.querySelectorAll(".assistant-message-assistant *")].some(e => e.textContent?.trim() === "Të dhëna shtesë të lexuara"),
      provisionalLeft: document.querySelectorAll(".chat-provisional").length,
      stored: document.querySelector('[data-testid="stored-text"]')?.textContent,
      dispositions: JSON.parse(document.querySelector('[data-testid="dispositions"]')?.textContent ?? "{}"),
    }));
    await page.screenshot({ path: path.join(out, `final-${width}.png`), fullPage: true });
    const lab = await page.evaluate(() => window.__lab);
    report.push({ width, waiting, statusTree, final, lab, foreign });

    assert.deepEqual(foreign, [], "no request leaves the lab");
    assert.equal(lab.surfaceInStatus, 0, "no surface ever inside a status region");
    assert.ok(lab.maxStatusChars <= 80, `status text stays short (${lab.maxStatusChars})`);
    assert.ok(lab.statusTexts.some(t => t.endsWith(": 4")), "the status counted four readings");
    assert.equal(waiting.groupLive, "off");
    assert.equal(waiting.groupLabel, "Të dhënat e lexuara deri tani");
    assert.ok(waiting.overflow <= 0, `no horizontal overflow while waiting (${waiting.overflow}px)`);
    assert.ok(final.overflow <= 0, `no horizontal overflow in the final reply (${final.overflow}px)`);
    assert.equal(final.provisionalLeft, 0, "provisional data is gone at the end");
    assert.ok(final.section, "supplementary section present");
    assert.equal(final.stored, "SINTETIKE · Porositë e këtij muaji janë në kartën më poshtë.", "stored text (history, copy) unchanged");
    assert.equal(final.dispositions.syn_orders_count, "bound");
    for (const unit of ["syn_top_products", "syn_follow_ups", "syn_finding_support"]) assert.equal(final.dispositions[unit], "sectioned", unit);
    await page.close();
  }
  console.log(JSON.stringify(report, null, 1));
  console.log("lab-check: PASS");
} finally {
  await browser.close();
}
