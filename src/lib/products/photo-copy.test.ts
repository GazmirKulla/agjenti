import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ products: [] as Record<string, unknown>[], updates: [] as { values: unknown; filters: unknown[][] }[] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const filters: unknown[][] = [];
  let values: unknown = null;
  const query: Record<string, unknown> = {};
  Object.assign(query, {
    select: () => query, in: () => query, update: (v: unknown) => { values = v; return query; },
    eq: (...f: unknown[]) => { filters.push(f); return query; }, is: (...f: unknown[]) => { filters.push(["is", ...f]); return query; },
    then: (resolve: (v: unknown) => unknown) => {
      if (values) m.updates.push({ values, filters });
      return Promise.resolve(values ? { error: null } : { data: m.products, error: null }).then(resolve);
    },
  });
  return query;
} }) }));
import { keepProductPhoto, repairInstagramPhotos, storedPhoto } from "./photo-copy";
import { readPublicFile } from "@/lib/business-assistant/public-page";

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.co";
const ours = (name: string) => `https://db.example.co/storage/v1/object/public/product-images/${name}`;
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0]);
const html = new TextEncoder().encode("<!doctype html><title>Not a photo</title>");
const deps = (bytes: Uint8Array | Error) => {
  const record = vi.fn(async () => undefined);
  const upload = vi.fn(async (path: string, _bytes: Uint8Array, _mime: string) => { void _bytes; void _mime; return ours(path); });
  const read = vi.fn(async () => { if (bytes instanceof Error) throw bytes; return { bytes, contentType: "image/jpeg" }; });
  return { record, upload, read, deps: { record, upload, read: read as unknown as typeof readPublicFile } };
};
beforeEach(() => { m.products = []; m.updates = []; });

it("keeps a photo from outside in storage, named by its content", async () => {
  const d = deps(jpeg);
  const stored = await keepProductPhoto("business", "https://scontent.cdninstagram.com/v/p.jpg?oe=1", d.deps);
  expect(storedPhoto(stored!)).toBe(true);
  expect(d.upload.mock.calls[0][0]).toMatch(/^business\/[0-9a-f]{32}\.jpg$/);
  expect(d.upload.mock.calls[0][2]).toBe("image/jpeg");
  expect(d.record).toHaveBeenCalledWith("system.product_photo", "stored", { businessId: "business" });
  // The same bytes keep the same name: a photo is stored once.
  await keepProductPhoto("business", "https://other.example.com/same.jpg", d.deps);
  expect(d.upload.mock.calls[1][0]).toBe(d.upload.mock.calls[0][0]);
});

it("keeps the original link, and records why, when the file is not a photo or cannot be read", async () => {
  const notPhoto = deps(html);
  expect(await keepProductPhoto("business", "https://shop.example.com/p", notPhoto.deps)).toBe("https://shop.example.com/p");
  expect(notPhoto.upload).not.toHaveBeenCalled();
  expect(notPhoto.record).toHaveBeenCalledWith("system.product_photo", "kept_original", expect.objectContaining({ reason: expect.stringMatching(/^copy:/) }));
  const blocked = deps(new Error("Private address"));
  expect(await keepProductPhoto("business", "https://intranet.example/p.jpg", blocked.deps)).toBe("https://intranet.example/p.jpg");
  expect(blocked.record).toHaveBeenCalledWith("system.product_photo", "kept_original", expect.anything());
});

it("leaves a stored photo, an empty field and a non-web value as they are", async () => {
  const d = deps(jpeg);
  expect(await keepProductPhoto("business", ours("business/a.jpg"), d.deps)).toBe(ours("business/a.jpg"));
  expect(await keepProductPhoto("business", null, d.deps)).toBeNull();
  expect(await keepProductPhoto("business", "data:image/png;base64,AAAA", d.deps)).toBe("data:image/png;base64,AAAA");
  expect(d.read).not.toHaveBeenCalled();
});

it("repairs only the photo of products imported from these posts, and only while it is still the one read", async () => {
  m.products = [
    { id: "p1", external_id: "ig:1", image_url: "https://scontent.cdninstagram.com/old1.jpg" },
    { id: "p2", external_id: "ig:2", image_url: ours("business/kept.jpg") },
    { id: "p3", external_id: "ig:3", image_url: null },
  ];
  const d = deps(jpeg);
  const repaired = await repairInstagramPhotos("business", [{ id: "1", imageUrl: "https://scontent.cdninstagram.com/new1.jpg" },
    { id: "2", imageUrl: "https://scontent.cdninstagram.com/new2.jpg" }, { id: "3", imageUrl: "https://scontent.cdninstagram.com/new3.jpg" }], d.deps);
  expect(repaired).toBe(2);
  expect(d.read).toHaveBeenCalledTimes(2);
  expect(m.updates.map(u => Object.keys(u.values as object))).toEqual([["image_url"], ["image_url"]]);
  expect(m.updates[0].filters).toContainEqual(["image_url", "https://scontent.cdninstagram.com/old1.jpg"]);
  expect(m.updates[1].filters).toContainEqual(["is", "image_url", null]);
});

it("never reads a private address", async () => {
  await expect(readPublicFile("http://127.0.0.1/p.jpg", 1000)).rejects.toThrow(/Private address/);
  await expect(readPublicFile("http://10.0.0.5/p.jpg", 1000)).rejects.toThrow(/Private address/);
});
