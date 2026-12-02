import { expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
import { readinessFrom, readinessSummary } from "./readiness";
import type { SetupStatus } from "./model";

const status: SetupStatus = { available: true, connected: true, productCount: 0, usableProducts: 0,
  knowledgeCount: 3, agentReady: true, signature: "s", tested: false, launched: false };

it("is ready to go live without a test, and live only with replies on", () => {
  const ready = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana");
  expect(ready.live).toBe(false);
  expect(ready.blocked).toBeNull();
  expect(readinessSummary(ready)).toMatchObject({ live: false, done: 3, total: 4, next: { key: "live", path: "/b/zana/integrations" } });
  expect(readinessFrom(status, true, { instagram: "zana", whatsapp: false }, "/b/zana").live).toBe(true);
});

it("points at the channel first when nothing is connected", () => {
  const ready = readinessFrom({ ...status, connected: false }, false, { instagram: null, whatsapp: false }, "/b/zana");
  expect(ready.blocked).toMatch(/Lidh Instagram-in/);
  expect(readinessSummary(ready)?.next).toMatchObject({ key: "channel", path: "/b/zana/integrations" });
});

it("starts with the profile questions until they are answered or left for later, without blocking go-live", () => {
  const open = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana", { open: true });
  expect(open.steps[0]).toMatchObject({ key: "sources", recommended: true, href: "/b/zana/knowledge" });
  expect(open.steps[1]).toMatchObject({ key: "profile", done: false, href: "/b/zana" });
  expect(open.blocked).toBeNull();
  expect(readinessSummary(open)).toMatchObject({ done: 3, total: 5, next: { key: "profile", path: "/b/zana" } });
  expect(readinessSummary(open)?.steps.map((step) => step.key)).toEqual(["sources", "profile", "knowledge", "agent", "test", "channel", "live"]);
  const answered = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana", { open: false });
  expect(readinessSummary(answered)?.next?.key).toBe("live");
});

const empty = { version: 1 as const };
const stated = { version: 1 as const, identity: { activity: "Materiale edukative për fëmijë" }, contacts: { website: "https://filiz.al/" } };

it("counts the profile done only when it says who the business is and how to reach it, with or without an address", () => {
  const before = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana", { open: false }, { publicProfile: empty, waiting: 8 });
  expect(before.steps.find((step) => step.key === "profile")).toMatchObject({ done: false, href: "/b/zana/agents/business", action: "Plotëso profilin" });
  expect(before.profileMissing).toEqual(["Përshkrimi", "Veprimtaria", "Telefoni", "Email-i", "Website-i", "Adresa", "Orari"]);
  // Not a gate: the replies can still be switched on, and the customers waiting are known before that.
  expect(before.blocked).toBeNull();
  expect(before.waiting).toBe(8);
  const online = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana", { open: false }, { publicProfile: stated });
  expect(online.steps.find((step) => step.key === "profile")?.done).toBe(true);
  // Open onboarding questions are answered in the card first.
  const questions = readinessFrom(status, false, { instagram: "zana", whatsapp: false }, "/b/zana", { open: true }, { publicProfile: stated });
  expect(questions).toMatchObject({ profileQuestions: true });
  expect(questions.steps.find((step) => step.key === "profile")).toMatchObject({ done: false, href: "/b/zana" });
});

it("after going live lists what weakens the answers, and nothing once only recommended steps are left", () => {
  const live = readinessFrom(status, true, { instagram: "filiz", whatsapp: false }, "/b/filiz", null,
    { publicProfile: empty, undescribed: { products: 3, services: 2 }, review: 4 });
  expect(live.live).toBe(true);
  expect(live.improve.map((step) => [step.key, step.href, !!step.recommended])).toEqual([
    ["profile", "/b/filiz/agents/business", false], ["products", "/b/filiz/products", false], ["services", "/b/filiz/services", false],
    ["review", "/b/filiz/agents/learn?tab=shqyrtim", false], ["whatsapp", "/b/filiz/integrations", true],
  ]);
  expect(live.improve[1].detail).toMatch(/^3 produkte pa përshkrim: Agjenti i gjen/);
  expect(readinessFrom(status, true, { instagram: "filiz", whatsapp: false }, "/b/filiz", null,
    { publicProfile: stated, undescribed: { products: 1, services: 0 } }).improve[0].detail).toMatch(/^1 produkt pa përshkrim: Agjenti e gjen/);
  const onlyWhatsApp = readinessFrom(status, true, { instagram: "filiz", whatsapp: false }, "/b/filiz", null,
    { publicProfile: stated, undescribed: { products: 0, services: 0 }, review: 0 });
  expect(onlyWhatsApp.improve).toEqual([]);
  // Before going live there is nothing to improve yet: the steps come first.
  expect(readinessFrom(status, false, { instagram: "filiz", whatsapp: false }, "/b/filiz", null, { publicProfile: empty, review: 4 }).improve).toEqual([]);
});
