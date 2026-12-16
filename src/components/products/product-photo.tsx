"use client";
import { useRef, useState } from "react";
import { Icon } from "@/components/dashboard/icon";
import { uploadProductImage } from "@/lib/products/image-actions";
import { MAX_PHOTO_TITLE, MAX_PRODUCT_PHOTOS, type ProductPhoto as ProductPhotoItem } from "@/lib/products/photos";

const MAX_SIDE = 1600;
const KEEP_AS_IS = 1_500_000;

/** A phone photo made small enough to send: at most 1600 px on its long side, JPEG. */
async function shrink(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= KEEP_AS_IS && ["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("encode");
  return new File([blob], "foto.jpg", { type: "image/jpeg" });
}

/**
 * The product's photos, changed in place: upload several from the device or add a link, give each a title, put
 * them in order. The cover is shown large and the others in a grid under it; the chosen one is edited below. The first is the cover (the product's image_url). The gallery goes with the form as photos_json
 * and is saved with the product.
 */
export function ProductPhotos({ slug, initial, name, onChange }: {
  slug: string; initial: ProductPhotoItem[]; name: string; onChange: (photos: ProductPhotoItem[]) => void;
}) {
  const [photos, setPhotos] = useState(initial);
  const [link, setLink] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  // The photo whose title and place are edited under the grid; kept inside the list as photos are removed.
  const [selected, setSelected] = useState(0);
  const shown = Math.min(selected, Math.max(photos.length - 1, 0));
  const set = (next: ProductPhotoItem[]) => { setPhotos(next); onChange(next); };
  const room = MAX_PRODUCT_PHOTOS - photos.length;
  const move = (from: number, to: number) => {
    if (to < 0 || to >= photos.length) return;
    const next = [...photos];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    set(next);
    setSelected(to);
  };

  async function upload(files: File[]) {
    setError("");
    if (files.length > room) setError(`Një produkt mund të ketë deri në ${MAX_PRODUCT_PHOTOS} foto; u shtuan vetëm ${Math.max(room, 0)}.`);
    setBusy(true);
    let next = photos;
    try {
      for (const file of files.slice(0, Math.max(room, 0))) {
        try {
          const data = new FormData();
          data.set("file", await shrink(file));
          const result = await uploadProductImage(slug, data);
          if ("error" in result) { setError(result.error); continue; }
          next = [...next, { url: result.url, title: "" }];
          set(next);
        } catch {
          setError("Një foto nuk u lexua. Provo një foto tjetër.");
        }
      }
    } finally {
      setBusy(false);
      if (picker.current) picker.current.value = "";
    }
  }

  function addLink() {
    const url = link.trim();
    if (!/^https?:\/\/\S+$/.test(url)) { setError("URL e fotos duhet të fillojë me http ose https."); return; }
    if (photos.some(photo => photo.url === url)) { setError("Kjo foto është shtuar tashmë."); return; }
    if (room <= 0) { setError(`Një produkt mund të ketë deri në ${MAX_PRODUCT_PHOTOS} foto.`); return; }
    setError("");
    set([...photos, { url, title: "" }]);
    setLink("");
    setLinkOpen(false);
  }

  return <section className="panel section-pad product-photo" aria-label="Fotot e produktit" id="product-media">
    <h2>Foto</h2>
    <input type="hidden" name="photos_json" value={JSON.stringify(photos)} />
    <input type="hidden" name="image_url" value={photos[0]?.url ?? ""} />
    {photos.length ? <>
      <ol className="product-photo-grid">
        {photos.map((photo, index) => <li key={photo.url} className={index === 0 ? "is-cover" : undefined}>
          <button type="button" className={index === shown ? "product-photo-thumb is-selected" : "product-photo-thumb"} aria-pressed={index === shown}
            aria-label={`Zgjidh foton ${index + 1}${photo.title ? `: ${photo.title}` : ""}`} onClick={() => setSelected(index)}>
            <img src={photo.url} alt={photo.title || name || "Foto e produktit"} />
            {index === 0 && <span className="product-photo-cover">Kopertina</span>}
          </button>
        </li>)}
      </ol>
      <div className="product-photo-editor">
        <input className="field" aria-label={`Titulli i fotos ${shown + 1}`} placeholder="Titulli i fotos (opsional)"
          maxLength={MAX_PHOTO_TITLE} value={photos[shown].title} disabled={busy}
          onChange={e => set(photos.map((item, i) => i === shown ? { ...item, title: e.target.value } : item))} />
        <div className="product-photo-tools">
          {shown > 0 && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => move(shown, 0)}>Bëje kopertinë</button>}
          <span className="product-photo-tools-end">
            <button type="button" className="btn btn-ghost" disabled={busy || shown === 0} onClick={() => move(shown, shown - 1)} aria-label={`Lëviz para foton ${shown + 1}`}>←</button>
            <button type="button" className="btn btn-ghost" disabled={busy || shown === photos.length - 1} onClick={() => move(shown, shown + 1)} aria-label={`Lëviz pas foton ${shown + 1}`}>→</button>
            <button type="button" className="btn btn-ghost product-photo-remove" disabled={busy} onClick={() => set(photos.filter((_, i) => i !== shown))} aria-label={`Hiq foton ${shown + 1}`}><Icon name="trash" size={15} /></button>
          </span>
        </div>
      </div>
    </> : <button type="button" className="product-photo-frame" disabled={busy} onClick={() => picker.current?.click()} aria-label="Ngarko foto">
      <span className="product-photo-empty">
        <Icon name="image" size={28} />
        <span>Ngarko foto</span>
        <small>JPG, PNG ose WebP · deri në {MAX_PRODUCT_PHOTOS}</small>
      </span>
      {busy && <span className="product-photo-busy" role="status">Duke ngarkuar…</span>}
    </button>}
    {busy && photos.length > 0 && <p role="status" className="muted-copy">Duke ngarkuar…</p>}
    <input ref={picker} type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden
      onChange={e => { const files = [...(e.target.files ?? [])]; if (files.length) void upload(files); }} />
    <div className="product-photo-actions">
      <button type="button" className="btn btn-ghost" disabled={busy || room <= 0} onClick={() => picker.current?.click()}>
        <Icon name="image" size={16} /> {photos.length ? "Shto foto" : "Ngarko"}
      </button>
      <button type="button" className="btn btn-ghost" aria-expanded={linkOpen} disabled={busy || room <= 0} onClick={() => setLinkOpen(open => !open)}>
        <Icon name="link" size={16} /> URL
      </button>
    </div>
    {linkOpen && <div className="product-photo-link">
      <input type="url" className="field" aria-label="URL e fotos" placeholder="https://" value={link}
        onChange={e => setLink(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addLink(); } }} />
      <button type="button" className="btn btn-ghost" onClick={addLink}>Shto</button>
    </div>}
    {photos.length > 1 && <p className="muted-copy product-photo-hint">Agjenti dërgon kopertinën kur sugjeron produktin, dhe të tjerat kur klienti kërkon më shumë foto.</p>}
    {error && <p role="alert" className="form-feedback-error">{error}</p>}
  </section>;
}
