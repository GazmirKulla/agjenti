import { expect, it } from "vitest";
import { parseProductPhotos, productPhotos, MAX_PRODUCT_PHOTOS } from "./photos";
import { parseProductForm } from "./parse";

it("keeps the gallery's order and titles, trims them and drops a repeated photo", () => {
  expect(parseProductPhotos(JSON.stringify([{ url: " https://cdn.test/a.jpg ", title: "  Kopertina   e  re " }, { url: "https://cdn.test/b.jpg", title: "" },
    { url: "https://cdn.test/a.jpg", title: "Përsëri" }]))).toEqual({ photos: [{ url: "https://cdn.test/a.jpg", title: "Kopertina e re" }, { url: "https://cdn.test/b.jpg", title: "" }] });
});

it("refuses what the database would refuse: a non-web link, a long title, too many photos, a malformed list", () => {
  expect(parseProductPhotos(JSON.stringify([{ url: "javascript:alert(1)", title: "" }]))).toHaveProperty("error");
  expect(parseProductPhotos(JSON.stringify([{ url: "https://cdn.test/a.jpg", title: "x".repeat(121) }]))).toHaveProperty("error");
  expect(parseProductPhotos(JSON.stringify(Array.from({ length: MAX_PRODUCT_PHOTOS + 1 }, (_, i) => ({ url: `https://cdn.test/${i}.jpg`, title: "" }))))).toHaveProperty("error");
  expect(parseProductPhotos("{")).toHaveProperty("error");
  expect(parseProductPhotos(JSON.stringify({ url: "https://cdn.test/a.jpg" }))).toHaveProperty("error");
});

it("reads a stored gallery, or the single photo of a row without one", () => {
  expect(productPhotos({ photos: [{ url: "https://cdn.test/a.jpg", title: "A" }], image_url: "https://cdn.test/a.jpg" })).toEqual([{ url: "https://cdn.test/a.jpg", title: "A" }]);
  expect(productPhotos({ image_url: "https://cdn.test/old.jpg" })).toEqual([{ url: "https://cdn.test/old.jpg", title: "" }]);
  expect(productPhotos({ photos: [], image_url: null })).toEqual([]);
});

it("makes the gallery's first photo the product's cover when the form carries the gallery", () => {
  const form = new FormData();
  form.set("name", "Bllokues parkimi");
  form.set("image_url", "https://cdn.test/stale.jpg");
  form.set("photos_json", JSON.stringify([{ url: "https://cdn.test/b.jpg", title: "Kopertina" }, { url: "https://cdn.test/a.jpg", title: "Bateria" }]));
  expect(parseProductForm(form)).toMatchObject({ imageUrl: "https://cdn.test/b.jpg", photos: [{ url: "https://cdn.test/b.jpg", title: "Kopertina" }, { url: "https://cdn.test/a.jpg", title: "Bateria" }] });
  form.set("photos_json", "[]");
  expect(parseProductForm(form)).toMatchObject({ imageUrl: null, photos: [] });
  form.delete("photos_json");
  expect(parseProductForm(form)).toMatchObject({ imageUrl: "https://cdn.test/stale.jpg", photos: null });
});
