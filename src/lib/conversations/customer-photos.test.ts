import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import { recentCustomerPhotos } from "./customer-photos";
import { photoEventIds } from "./message-corrections";

const database = (result: unknown) => {
  const query: Record<string, unknown> = {};
  const eq = vi.fn(() => query);
  Object.assign(query, { select: () => query, eq, not: () => query, gte: () => query, order: () => query, limit: async () => result });
  return { db: { from: () => query } as unknown as SupabaseClient, eq };
};
it("lists only images, under the ids the order uses, within this business's conversation", async () => {
  const { db, eq } = database({ error: null, data: [{ id: "m1", body: " kjo foto ", created_at: "2026-12-13T10:00:00Z", media: [{ kind: "audio" }, { kind: "image" }] }, { id: "m2", body: null, created_at: "2026-12-13T09:00:00Z", media: [null, { kind: "image" }] }] });
  expect(await recentCustomerPhotos(db, "b", "c")).toEqual([{ id: "m1:1", at: Date.parse("2026-12-13T10:00:00Z"), text: "kjo foto" }, { id: "m2:1", at: Date.parse("2026-12-13T09:00:00Z") }]);
  expect(eq).toHaveBeenCalledWith("business_id", "b"); expect(eq).toHaveBeenCalledWith("conversation_id", "c");
});
it("fails the read instead of saying no photo was sent", async () => {
  await expect(recentCustomerPhotos(database({ error: { code: "x" }, data: null }).db, "b", "c")).rejects.toThrow("Conversation photos unavailable");
});
it("finds the turn that took a photo of a deleted message", () => {
  const instance = (status: string) => ({ status, facts: { image: { media: ["m1:0"], eventId: `job:${status}` }, other: { eventId: "job:9" } } });
  expect(photoEventIds({ instances: { a: instance("waiting_input"), b: instance("completed") } } as never, "m1")).toEqual(["job:waiting_input"]);
});
