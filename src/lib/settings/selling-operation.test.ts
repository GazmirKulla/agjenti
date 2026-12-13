import { beforeEach, expect, it, vi } from "vitest";
import type { Selling } from "@/lib/products/selling";

const m = vi.hoisted(() => ({ selling: null as unknown, read: true, saved: [] as unknown[] }));
vi.mock("@/lib/products/selling-store", () => ({ readBusinessSelling: async () => ({ selling: m.selling, read: m.read }), storeSelling: async (...args: unknown[]) => { m.saved.push(args[2]); return { selling: null }; } }));
const { executeSettingsOperation, prepareSettingsOperation } = await import("./operations");
const chat: Selling = { primary: "chat", secondary: "website", link: "https://dyqani.test/" };
beforeEach(() => { m.selling = chat; m.read = true; m.saved = []; });

it("shows before and after, and keeps what the owner did not name", async () => {
  expect((await prepareSettingsOperation("b", "selling.settings", { primary: "shop" })).lines).toEqual([{ label: "Si shitet", before: "Në bisedë, edhe te faqja", after: "Në dyqan, edhe te faqja" }]);
  // The stored second way becomes the primary one: it is not asked to differ from itself.
  expect((await prepareSettingsOperation("b", "selling.settings", { primary: "website" })).lines).toEqual([{ label: "Si shitet", before: "Në bisedë, edhe te faqja", after: "Te faqja" }]);
  await expect(prepareSettingsOperation("b", "selling.settings", { primary: "chat" })).rejects.toThrow("tashmë");
  m.read = false;
  await expect(prepareSettingsOperation("b", "selling.settings", { primary: "shop" })).rejects.toThrow("nuk u lexua");
});
it("saves only while the choice is the one the owner saw", async () => {
  const { snapshot } = await prepareSettingsOperation("b", "selling.settings", { primary: "shop", secondary: null });
  await executeSettingsOperation("b", "u", "selling.settings", { primary: "shop", secondary: null }, snapshot);
  expect(m.saved).toEqual([{ primary: "shop", secondary: null, link: "https://dyqani.test/" }]);
  m.selling = { ...chat, secondary: null };
  await expect(executeSettingsOperation("b", "u", "selling.settings", { primary: "shop" }, snapshot)).rejects.toThrow("ndryshoi");
});
