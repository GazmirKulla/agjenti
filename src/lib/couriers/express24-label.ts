/**
 * Express 24's label (GET /shipments/{code}/label) is a model, not a page: 100 mm wide, at most 100 mm high, the
 * Code 128 barcode on top and the parcel's QR at the bottom. This draws it as a page that prints itself; the QR is the
 * image Express 24 sends (a data URL), the barcode is drawn here from its payload.
 */

/** Code 128 bar and space widths, by symbol value (0–105); 106 is the stop symbol. */
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
] as const;
export const CODE128_PATTERNS = PATTERNS;
const START_B = 104;
const STOP = 106;

/** The symbol values of a Code 128 (set B) barcode for printable ASCII text, with its check symbol; null otherwise. */
export function code128Values(text: string): number[] | null {
  if (!text || !/^[\x20-\x7E]+$/.test(text)) return null;
  const data = [...text].map(ch => ch.charCodeAt(0) - 32);
  const check = data.reduce((sum, value, i) => sum + value * (i + 1), START_B) % 103;
  return [START_B, ...data, check, STOP];
}

/** The barcode as an SVG of `heightMm`, its modules scaled to the width it is placed in. */
export function code128Svg(text: string, heightMm = 14): string | null {
  const values = code128Values(text);
  if (!values) return null;
  const quiet = 10;
  let x = quiet;
  const bars: string[] = [];
  for (const value of values) {
    [...PATTERNS[value]].forEach((width, i) => {
      if (i % 2 === 0) bars.push(`M${x} 0h${width}v1h-${width}z`);
      x += Number(width);
    });
  }
  const total = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 1" preserveAspectRatio="none" style="width:100%;height:${heightMm}mm" role="img" aria-label="${escape(text)}"><path d="${bars.join("")}" fill="#000"/></svg>`;
}

const escape = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const record = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

/** The label page, or null when the model has no tracking code to print. */
export function express24LabelHtml(model: unknown): string | null {
  const label = record(model);
  const shipment = record(label.shipment);
  const code = text(shipment.tracking_code);
  if (!code) return null;
  const recipient = record(label.recipient);
  const sender = record(label.sender);
  const pkg = record(label.package);
  const value = record(pkg.value);
  const codes = record(label.codes);
  const qr = record(codes.qr);
  const barcodePayload = text(record(codes.barcode).payload) ?? code;
  const qrUrl = qr.available === true && typeof qr.data_url === "string" && /^data:image\/(png|svg\+xml|gif|jpeg);base64,[A-Za-z0-9+/=]+$/.test(qr.data_url) ? qr.data_url : null;
  const cityNumber = Number.isSafeInteger(record(label.routing).city_number) ? String(record(label.routing).city_number) : null;
  const flags = [pkg.can_open === true ? "Hapet" : "Nuk hapet", pkg.fragile === true && "Thyhet", pkg.express === true && "Ekspres", pkg.exchange === true && "Ndërrim"].filter(Boolean).join(" · ");
  const amount = text(value.amount);
  const place = [text(recipient.city), text(recipient.country)].filter(Boolean).join(", ");
  const from = [text(sender.name), text(sender.phone)].filter(Boolean).join(" · ");
  const barcode = code128Svg(barcodePayload);
  return `<!DOCTYPE html><html lang="sq"><head><meta charset="UTF-8"><title>${escape(code)}</title><style>
@page{size:100mm 100mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#000}
body{font:9pt/1.25 Arial,Helvetica,sans-serif}.label{width:100mm;max-height:100mm;padding:3mm;overflow:hidden;display:flex;flex-direction:column;gap:1.5mm}
.code{font:700 13pt/1 Arial,sans-serif;letter-spacing:.3mm;text-align:center}.row{display:flex;justify-content:space-between;gap:2mm;align-items:flex-start}
.to strong{font-size:11pt;display:block}.city{font:700 22pt/1 Arial,sans-serif;border:.5mm solid #000;padding:1mm 2mm;min-width:14mm;text-align:center}
.cod{font:700 12pt/1.1 Arial,sans-serif}.small{font-size:7.5pt}.qr{width:24mm;height:24mm;image-rendering:pixelated}
@media screen{body{background:#eee;padding:8mm}.label{background:#fff;outline:.2mm dashed #999;margin:auto}}
</style></head><body><div class="label">
${barcode ?? ""}<div class="code">${escape(code)}</div>
<div class="row"><div class="to"><strong>${escape(text(recipient.name))}</strong>${escape(text(recipient.phone))}<br>${escape(text(recipient.address))}${place ? `<br>${escape(place)}` : ""}</div>
${cityNumber ? `<div class="city">${escape(cityNumber)}</div>` : ""}</div>
<div class="row"><div><div class="cod">${amount ? `${escape(amount)} ${escape(text(value.currency))}` : ""}</div><div>${escape(text(pkg.weight))} kg · ${escape(flags)}</div>
${text(pkg.notes) ? `<div class="small">${escape(text(pkg.notes))}</div>` : ""}${from ? `<div class="small">Nga: ${escape(from)}</div>` : ""}
${text(shipment.external_id) ? `<div class="small">Ref: ${escape(text(shipment.external_id))}</div>` : ""}</div>
${qrUrl ? `<img class="qr" src="${qrUrl}" alt="QR">` : ""}</div>
</div><script>window.addEventListener("load",function(){window.print()})</script></body></html>`;
}
