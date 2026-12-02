/** The photo formats a product may have, recognised by their first bytes (not by name or header). */
const TYPES: { mime: string; ext: string; magic: (b: Uint8Array) => boolean }[] = [
  { mime: "image/jpeg", ext: "jpg", magic: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", magic: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/webp", ext: "webp", magic: b => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP" },
];
export const PRODUCT_PHOTO_BUCKET = "product-images";
export const productPhotoMimes = TYPES.map(type => type.mime);
export function photoType(bytes: Uint8Array) {
  return TYPES.find(type => bytes.length > 12 && type.magic(bytes)) ?? null;
}
