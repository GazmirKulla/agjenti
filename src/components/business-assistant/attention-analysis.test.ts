import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AttentionItem, AttentionMessage } from "@/lib/business-assistant/attention-model";
import { AttentionAnalysis, failureText, isOutdated, sourceHref, type Analysis } from "./attention-analysis";

const item = { id: "unanswered:11111111-1111-4111-8111-111111111111", kind: "unanswered_customer", title: "", detail: "", href: "", action: "" } as AttentionItem;
const at = "2026-12-07T12:30:00.000Z";
const message = (from: AttentionMessage["from"], text: string, when: string): AttentionMessage => ({ id: when, from, text, media: false, deleted: false, at: when });
const html = (initial: Parameters<typeof AttentionAnalysis>[0]["initial"], messages?: AttentionMessage[]) =>
  renderToStaticMarkup(createElement(AttentionAnalysis, { slug: "shop", item, initial, messages }));
const done = (understanding: object, extra: Partial<Analysis> = {}) => ({ phase: "done" as const, analysis: { understanding, createdAt: at, ...extra } as Analysis });

describe("Analiza e Agjentit", () => {
  it("starts with nothing read: one button, no model call until the owner asks", () => {
    const out = html(undefined);
    expect(out).toContain("Analiza e Agjentit");
    expect(out).toContain("Kupto rastin");
    expect(out).not.toContain("Analizo përsëri");
  });

  it("shows loading without any way to send the request again", () => {
    const out = html({ phase: "loading" });
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain("Agjenti po analizon bisedën");
    expect(out).not.toContain("<button");
  });

  it("gives each outcome its own words and icon, and only a recommendation carries a step", () => {
    const outcomes = [
      [{ outcome: "action_recommended", action: { id: "reply", label: "Përgjigju klientit", href: "/b/shop/inbox/c1" }, reason: "R.", evidence: "a mund ta kthej?" }, "Rekomandohet një veprim"],
      [{ outcome: "no_action_needed", reason: "R.", evidence: "tani po shikoj" }, "Nuk kërkohet veprim tani"],
      [{ outcome: "insufficient_evidence", reason: "R.", missing: "Gjendja e dërgesës.", evidence: null }, "Informacion i pamjaftueshëm"],
      [{ outcome: "unsupported_action", reason: "R.", need: "Rimbursim.", evidence: "dua paratë" }, "Veprimi nuk mbështetet këtu"],
      [{ outcome: "failed", failure: "provider" }, "Analiza nuk u përfundua"],
    ] as const;
    const pages = outcomes.map(([understanding]) => html(done(understanding)));
    pages.forEach((out, index) => expect(out).toContain(outcomes[index][1]));
    expect(new Set(pages.map(out => out.match(/data-tone="([a-z]+)"/)?.[1])).size).toBe(4);
    expect(pages[0]).toContain('href="/b/shop/inbox/c1"');
    pages.slice(1).forEach(out => expect(out).not.toContain("/inbox/"));
    expect(pages[2]).toContain("Mungon");
    expect(pages[3]).toContain("Nevojitet");
    // A failure is not a finding about the business: no proposal note, no outcome claim.
    expect(pages[4]).not.toContain("Agjenti propozon");
  });

  it("shows the customer's words with the time of their message, and the business records it rests on as links", () => {
    const out = html(done({ outcome: "no_action_needed", reason: "R.", evidence: "po  shikoj",
      basis: [{ ref: "knowledge:k1", kind: "knowledge", title: "Kthimet" }, { ref: "instructions", kind: "instructions", title: "Udhëzimet e Agjentit" }] }),
      [message("staff", "po shikoj edhe ne", "2026-12-07T11:00:00.000Z"), message("customer", "Tani po shikoj", "2026-12-07T10:00:00.000Z")]);
    expect(out).toContain("po  shikoj");
    expect(out).toContain("Klienti · ");
    expect(out).toContain('href="/b/shop/knowledge?entry=k1"');
    expect(out).toContain('href="/b/shop/agents"');
  });

  it("hides empty evidence instead of showing an empty section", () => {
    const out = html(done({ outcome: "insufficient_evidence", reason: "R.", missing: "M.", evidence: null, basis: [] }));
    expect(out).not.toContain("attention-analysis-evidence");
  });

  it("shows what a quote shows next to it, and a 'nothing needed' that rests on an order fact without a quote", () => {
    const withShows = html(done({ outcome: "no_action_needed", reason: "R", evidence: "Jo, faleminderit", evidenceShows: "Klienti refuzoi produktin shtesë të ofruar, jo porosinë." }));
    expect(withShows).toContain("Çfarë tregon");
    expect(withShows).toContain("refuzoi produktin shtesë");
    const fromFact = html(done({ outcome: "no_action_needed", reason: "Faqja e tregon të dorëzuar.", evidence: null, evidenceShows: null,
      basis: [{ ref: "order:o1", kind: "order", title: "Porosia #1002" }] }));
    expect(fromFact).not.toContain("<blockquote");
    expect(fromFact).toContain("Porosia #1002");
  });

  it("says an earlier automatic reading is not shown once what it rested on changed, and offers a new one", () => {
    const out = renderToStaticMarkup(createElement(AttentionAnalysis, { slug: "shop", item, staleReading: true }));
    expect(out).toContain("nuk shfaqet");
    expect(out).toContain("Kupto rastin");
  });

  it("shows the server's own reading as already made, marked as automatic, with the way to read again", () => {
    const ready = { understanding: { outcome: "no_action_needed", reason: "Klienti falënderoi.", evidence: "Faleminderit" }, createdAt: at, reused: true, origin: "automatic" } as Analysis;
    const out = renderToStaticMarkup(createElement(AttentionAnalysis, { slug: "shop", item, ready }));
    expect(out).toContain("Analizuar automatikisht");
    expect(out).toContain("Nuk kërkohet veprim tani");
    expect(out).toContain("Analizo përsëri");
    expect(out).not.toContain("Kupto rastin");
  });

  it("says a reading was reused, and that newer messages make it outdated", () => {
    const reused = html(done({ outcome: "no_action_needed", reason: "R.", evidence: "x" }, { reused: true }), [message("customer", "x", "2026-12-07T12:00:00.000Z")]);
    expect(reused).toContain("E ruajtur · ");
    expect(reused).not.toContain("Ka mesazhe të reja");
    const outdated = html(done({ outcome: "no_action_needed", reason: "R.", evidence: "x" }), [message("customer", "x", "2026-12-07T13:00:00.000Z")]);
    expect(outdated).toContain("Ka mesazhe të reja pas kësaj analize");
    expect(outdated).toContain("Analizo përsëri");
  });

  it("offers to try again only where it can help: never after the daily limit or without a customer message", () => {
    expect(html(done({ outcome: "failed", failure: "budget_exhausted" }))).not.toContain("Analizo përsëri");
    expect(html(done({ outcome: "failed", failure: "no_customer_message" }))).not.toContain("Analizo përsëri");
    expect(html(done({ outcome: "failed", failure: "timeout" }))).toContain("Analizo përsëri");
    expect(html({ phase: "error" })).toContain("Analizo përsëri");
    expect(failureText("budget_exhausted").text).toContain("kufiri ditor");
  });
});

describe("the owner's feedback on a reading", () => {
  const recommend = { outcome: "action_recommended", action: { id: "reply", label: "Përgjigju", href: "/b/shop/inbox/c1" }, reason: "R.", evidence: "a e keni?" };
  it("offers a rating only for a stored reading where the server can keep it", () => {
    expect(html(done(recommend, { id: "r1", feedback: true }))).toContain('aria-label="Vlerëso analizën"');
    expect(html(done(recommend, { id: "r1", feedback: false }))).not.toContain("Vlerëso analizën");
    expect(html(done(recommend, { feedback: true }))).not.toContain("Vlerëso analizën");
    expect(html(done({ outcome: "failed", failure: "provider" }, { id: "r1", feedback: true }))).not.toContain("Vlerëso analizën");
  });
  it("names usefulness and correctness apart, none chosen at first", () => {
    const out = html(done(recommend, { id: "r1", feedback: true }));
    for (const label of ["E dobishme", "Jo e dobishme", "E pasaktë"]) expect(out).toContain(label);
    expect(out).not.toContain('aria-pressed="true"');
  });
});

describe("helpers", () => {
  it("compares times, not message ids, to decide a reading is outdated", () => {
    const analysis = { understanding: { outcome: "failed", failure: "x" }, createdAt: at } as Analysis;
    expect(isOutdated(analysis, [message("agent", "a", "2026-12-07T12:29:59.000Z")])).toBe(false);
    expect(isOutdated(analysis, [message("agent", "a", "2026-12-07T12:30:01.000Z")])).toBe(true);
    expect(isOutdated(analysis, undefined)).toBe(false);
  });

  it("links each kind of record to where the owner already edits it, and nothing unknown", () => {
    expect(sourceHref("/b/s", { ref: "product:p1", kind: "product", title: "" })).toBe("/b/s/products/p1");
    expect(sourceHref("/b/s", { ref: "service:s1", kind: "service", title: "" })).toBe("/b/s/services");
    expect(sourceHref("/b/s", { ref: "profile", kind: "profile", title: "" })).toBe("/b/s/agents/business");
    expect(sourceHref("/b/s", { ref: "process", kind: "process", title: "" })).toBe("/b/s/agents/process");
    expect(sourceHref("/b/s", { ref: "x", kind: "other", title: "" })).toBeNull();
  });
});
