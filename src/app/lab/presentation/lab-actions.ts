/**
 * SINTETIKE: Phase 4b cases for the presentation lab (development only). Invented calculation and form datasets stand
 * in for the readers and operation-form definitions the CLI session owns (docs/research/assistant-phase4b-reuse.md);
 * no production path imports this. Compositions are hand-written in the answer contract's form (no model), and every
 * prepare/confirm answer comes from the lab's mock adapter (lab-actions-adapter.ts): nothing is prepared, stored or
 * executed anywhere.
 */
import type { Dataset } from "@/lib/presentation/protocol";
import { LAB_BUSINESS } from "@/lib/presentation/lab";
import type { LabReply } from "./lab-compositions";

const at = (reader: string) => ({ reader, businessId: LAB_BUSINESS, generatedAt: "2026-12-12T11:00:00Z", timezone: "Europe/Tirane", partial: false, synthetic: true as const });

/** What the mock adapter answers for a case: how preparing goes, then confirming. */
export type ActionScript = {
  /** false: the reply is read back from history (no prepare, no confirm). */
  live: boolean;
  prepare: "preview" | "refuse";
  refusal?: string;
  /** The ticket expires this long after preparing (expired case). */
  expiresInMs?: number;
  confirm: "completed" | "failed" | "uncertain_lost" | "expired";
  message?: string;
};
export type LabActionReply = LabReply & { script: ActionScript; offer: Record<string, Dataset> };

const DISCOUNT: Dataset = { shape: "calculation", provenance: at("synthetic.calculation"), label: "Zbritja për “Puzzle me personazhe”", calculator: "discount",
  inputs: [
    { key: "price", label: "Çmimi aktual", unit: "money", currency: "ALL", value: 2400, origin: "verified", editable: false },
    { key: "percent", label: "Zbritja", unit: "percent", value: 15, origin: "hypothetical", editable: true, min: 0, max: 60, step: 1 }],
  outputs: [
    { key: "new_price", label: "Çmimi pas zbritjes", unit: "money", currency: "ALL", value: 2040 },
    { key: "amount", label: "Zbritja për copë", unit: "money", currency: "ALL", value: 360 }],
  action: { operation: "product.edit", label: "Përgatit çmimin e ri" } };
const MARGIN: Dataset = { shape: "calculation", provenance: at("synthetic.calculation"), label: "Fitimi bruto për “Kupë me foto”", calculator: "margin",
  inputs: [
    { key: "price", label: "Çmimi i shitjes", unit: "money", currency: "ALL", value: 1200, origin: "verified", editable: false },
    { key: "cost", label: "Kostoja për copë", unit: "money", currency: "ALL", value: 700, origin: "hypothetical", editable: true, min: 0, max: 3000, step: 10 }],
  outputs: [
    { key: "profit", label: "Fitimi bruto për copë", unit: "money", currency: "ALL", value: 500 },
    { key: "margin", label: "Marzhi", unit: "percent", value: 41.7 }],
  note: "Kostoja nuk ruhet në Agjenti: është vlera që jep ti." };
const TARGET: Dataset = { shape: "calculation", provenance: at("synthetic.calculation"), label: "Objektivi i shitjeve për dhjetorin", calculator: "sales_target",
  inputs: [
    { key: "sold", label: "Shitur deri sot (ALL)", unit: "money", currency: "ALL", value: 186000, origin: "verified", editable: false },
    { key: "target", label: "Objektivi i muajit", unit: "money", currency: "ALL", value: 300000, origin: "hypothetical", editable: true, min: 0, max: 1000000, step: 5000 },
    { key: "days", label: "Ditë të mbetura", unit: "count", value: 19, origin: "verified", editable: false }],
  outputs: [
    { key: "remaining", label: "Mbetet për t’u shitur", unit: "money", currency: "ALL", value: 114000 },
    { key: "per_day", label: "Në ditë", unit: "money", currency: "ALL", value: 6000 },
    { key: "reached", label: "Arritur", unit: "percent", value: 62 }],
  note: "Vetëm porositë në ALL; porositë në EUR janë një matje më vete." };
const QUANTITY: Dataset = { shape: "calculation", provenance: at("synthetic.calculation"), label: "Oferta për sasi: “Kornizë druri”", calculator: "quantity_price",
  inputs: [
    { key: "unit_price", label: "Çmimi për copë", unit: "money", currency: "ALL", value: 900, origin: "verified", editable: false },
    { key: "quantity", label: "Sasia", unit: "count", value: 20, origin: "hypothetical", editable: true, min: 1, max: 200, step: 1 },
    { key: "percent", label: "Zbritja për sasinë", unit: "percent", value: 10, origin: "hypothetical", editable: true, min: 0, max: 40, step: 1 }],
  outputs: [
    { key: "total", label: "Totali", unit: "money", currency: "ALL", value: 16200 },
    { key: "saved", label: "Kursimi i klientit", unit: "money", currency: "ALL", value: 1800 }] };

const CURRENCIES = [{ value: "ALL", label: "Lekë (ALL)" }, { value: "EUR", label: "Euro (EUR)" }, { value: "USD", label: "Dollarë (USD)" }];
const PRODUCT_FORM: Dataset = { shape: "form", provenance: at("synthetic.operation_form"), label: "Produkt i ri", operation: "product.create", submit: "Shiko produktin para ruajtjes",
  fields: [
    { key: "name", label: "Emri", type: "text", required: true, value: "Kalendar 2027", maxLength: 160 },
    { key: "description", label: "Përshkrimi", type: "multiline", required: false, value: "Kalendar muri me 12 foto të personalizuara.", maxLength: 2000 },
    { key: "price_amount", label: "Çmimi", type: "money", required: false, currency: "ALL", value: 1500, min: 0 },
    { key: "currency", label: "Monedha", type: "currency", required: false, value: "ALL", options: CURRENCIES },
    { key: "is_active", label: "Publiko menjëherë (Agjenti e ofron)", type: "checkbox", required: false, value: false,
      help: "Pa e shënuar, produkti ruhet si draft." }] };
const KNOWLEDGE_FORM: Dataset = { shape: "form", provenance: at("synthetic.operation_form"), label: "Njohuri e re", operation: "knowledge.save", submit: "Shiko njohurinë",
  fields: [
    { key: "title", label: "Titulli", type: "text", required: true, value: "Orari për festat", maxLength: 160 },
    { key: "body", label: "Përmbajtja", type: "multiline", required: true, value: "", maxLength: 4000, help: "Çfarë duhet t’u thotë Agjenti klientëve." },
    { key: "is_active", label: "Aktive (Agjenti e përdor)", type: "checkbox", required: false, value: true }] };
const PRICE_FORM: Dataset = { shape: "form", provenance: at("synthetic.operation_form"), label: "Ndrysho çmimin", operation: "product.edit", submit: "Shiko ndryshimin",
  fields: [
    { key: "id", label: "Produkti", type: "entity", required: true, value: "5e7e7e7e-0000-4000-8000-000000000201",
      options: [{ value: "5e7e7e7e-0000-4000-8000-000000000201", label: "Puzzle me personazhe" }, { value: "5e7e7e7e-0000-4000-8000-000000000205", label: "Kupë me foto" }] },
    { key: "price_amount", label: "Çmimi i ri", type: "money", required: true, currency: "ALL", value: 2600, min: 0 }] };
/** Every other kind of field, so the lab shows each one the protocol allows. */
const CAMPAIGN_FORM: Dataset = { shape: "form", provenance: at("synthetic.operation_form"), label: "Fusha të tjera të formularit", operation: "service.save",
  fields: [
    { key: "category", label: "Kategoria", type: "select", required: false, options: [{ value: "a", label: "Fotografi" }, { value: "b", label: "Printim" }] },
    { key: "price_mode", label: "Mënyra e çmimit", type: "radio", required: true, value: "fixed", options: [{ value: "fixed", label: "Fiks" }, { value: "from", label: "Duke filluar nga" }] },
    { key: "duration_minutes", label: "Kohëzgjatja (minuta)", type: "number", required: false, value: 45, min: 5, max: 480 },
    { key: "starts", label: "Data e fillimit", type: "date", required: false, value: "2026-12-20" },
    { key: "period", label: "Periudha", type: "date_range", required: false, value: "2026-12-20/2027-01-06" }] };

const NARRATIVE_SOLD: Dataset = { shape: "scalar", provenance: at("synthetic.analytics"), label: "Shitur këtë muaj (ALL)", unit: "money", currency: "ALL", value: 186000, previous: 164500 };
const NARRATIVE_ORDERS: Dataset = { shape: "scalar", provenance: at("synthetic.analytics"), label: "Porosi këtë muaj", unit: "count", value: 74, previous: 69 };

const one = (data: string, type: "calculator" | "form") => ({ root: "s", components: [
  { id: "s", type: "stack", direction: "vertical", children: ["p", "x"] },
  { id: "p", type: "prose", text: type === "form" ? "Plotëso fushat; para se të ruhet shikon ndryshimin dhe e konfirmon." : "Ndrysho vlerat e supozuara për të parë efektin." },
  { id: "x", type, data }] });
const ok: ActionScript = { live: true, prepare: "preview", confirm: "completed", message: "Ndryshimi u ruajt (SINTETIK: asgjë nuk u shkrua)." };

export const ACTION_REPLIES: LabActionReply[] = [
  { key: "b1_discount", title: "4b · 1 Rrëshqitës zbritjeje", question: "Sa del çmimi i puzzle-it me 15% zbritje?", offer: { discount: DISCOUNT }, script: ok,
    note: "Çmimi është i verifikuar, përqindja e supozuar. Rrëshqitësi dhe fusha numerike janë e njëjta vlerë; rezultati llogaritet nga regjistri (këtu: llogaritës SINTETIK).",
    message: "Me 15% zbritje, puzzle-i del 2 040 ALL.", composition: one("discount", "calculator") },
  { key: "b2_margin", title: "4b · 2 Marzhi me kosto të ndryshueshme", question: "Sa fitoj për një kupë nëse kostoja është 700 lekë?", offer: { margin: MARGIN }, script: ok,
    note: "Kostoja është e pronarit (hipotetike). Kosto mbi çmimin jep fitim negativ; çmim zero jep marzh të padisponueshëm.",
    message: "Me kosto 700 ALL, fitimi bruto është 500 ALL për copë.", composition: one("margin", "calculator") },
  { key: "b3_target", title: "4b · 3 Objektivi i shitjeve", question: "Sa duhet të shes në ditë për të arritur 300 mijë këtë muaj?", offer: { target: TARGET }, script: ok,
    note: "Shitjet dhe ditët janë të verifikuara; objektivi ndryshohet. Shënimi i monedhës është i lexuesit.",
    message: "Të mbeten 114 000 ALL, rreth 6 000 ALL në ditë.", composition: one("target", "calculator") },
  { key: "b4_quantity", title: "4b · 4 Çmimi për sasi", question: "Sa del oferta për 20 korniza me 10% zbritje?", offer: { quantity: QUANTITY }, script: ok,
    note: "Dy hyrje të ndryshueshme. Asnjë veprim: oferta nuk ndryshon asgjë te biznesi.",
    message: "20 korniza me 10% zbritje dalin 16 200 ALL.", composition: one("quantity", "calculator") },
  { key: "b5_product_form", title: "4b · 5 Formular produkti", question: "Shto një produkt të ri: Kalendar 2027, 1500 lekë.", offer: { product: PRODUCT_FORM }, script: ok,
    note: "Fushat vijnë nga përkufizimi i operacionit product.create. Dërgimi përgatit ndryshimin në server; dialogu është ai ekzistues.",
    message: "Plotësova atë që më dhe; kontrolloje dhe shiko produktin para se të ruhet.", composition: one("product", "form") },
  { key: "b6_knowledge_form", title: "4b · 6 Formular njohurie", question: "Dua të shtoj orarin e festave te njohuritë.", offer: { knowledge: KNOWLEDGE_FORM }, script: ok,
    note: "Përmbajtja është e detyrueshme: shfletuesi e kërkon para dërgimit, serveri vendos.",
    message: "Shkruaj orarin; e shikon para se të ruhet.", composition: one("knowledge", "form") },
  { key: "b7_validation", title: "4b · 7 Gabim validimi nga serveri", question: "Shto produktin me çmim negativ.", script: { ...ok, prepare: "refuse", refusal: "Çmimi duhet të jetë 0 ose më shumë." },
    offer: { product: { ...PRODUCT_FORM, fields: (PRODUCT_FORM as Extract<Dataset, { shape: "form" }>).fields.map(f => f.key === "price_amount" ? { ...f, value: -100, min: undefined } : f) } },
    note: "Serveri refuzon hyrjen: mesazhi i tij shfaqet, formulari mbetet draft me vlerat e pronarit. Asnjë rregull i dytë validimi në klient.",
    message: "Plotësova formularin.", composition: one("product", "form") },
  { key: "b8_preview", title: "4b · 8 Paraqitja e ndryshimit të çmimit", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM }, script: ok,
    note: "Pas dërgimit serveri kthen pamjen para → pas; hapet dialogu ekzistues (ConfirmationDialog). Mbyllja e tij e lë si të anuluar.",
    message: "Shiko ndryshimin e çmimit para se ta konfirmosh.", composition: one("price", "form") },
  { key: "b9_confirm_cancel", title: "4b · 9 Konfirmo ose anulo", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM }, script: ok,
    note: "Anulo: “U anulua; nuk u bë asgjë”, dhe mund të përgatitet përsëri. Ndryshimi i një fushe pas përgatitjes e heq pamjen e vjetër.",
    message: "Shiko ndryshimin e çmimit.", composition: one("price", "form") },
  { key: "b10_success", title: "4b · 10 Sukses", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM }, script: ok,
    note: "Konfirmimi kthen “completed” nga përshtatësi SINTETIK; shfaqet mesazhi i serverit. Dy klikime të shpejta dërgojnë një konfirmim.",
    message: "Shiko ndryshimin e çmimit.", composition: one("price", "form") },
  { key: "b11_failure", title: "4b · 11 Dështim", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM },
    script: { ...ok, confirm: "failed", message: "Produkti ndryshoi ndërkohë; rishiko çmimin." },
    note: "Serveri raporton se nuk u krye: “Asgjë nuk ndryshoi” plus arsyeja e tij; mund të përgatitet përsëri.",
    message: "Shiko ndryshimin e çmimit.", composition: one("price", "form") },
  { key: "b12_uncertain", title: "4b · 12 E pasigurt", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM }, script: { ...ok, confirm: "uncertain_lost" },
    note: "Përgjigjja humbet (rrjeti): nuk shfaqet as sukses as dështim, por “E pasigurt”, pa buton për ta provuar sërish.",
    message: "Shiko ndryshimin e çmimit.", composition: one("price", "form") },
  { key: "b13_expired", title: "4b · 13 I skaduar", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM }, script: { ...ok, expiresInMs: 5000 },
    note: "Bileta sintetike vlen 5 sekonda (në Asistent: 10 minuta nga serveri). Pas skadimit nuk konfirmohet; përgatitet përsëri.",
    message: "Shiko ndryshimin e çmimit.", composition: one("price", "form") },
  { key: "b14_history", title: "4b · 14 Veprim historik", question: "Ndrysho çmimin e puzzle-it në 2600.", offer: { price: PRICE_FORM, discount: DISCOUNT }, script: { ...ok, live: false },
    note: "E njëjta përgjigje e lexuar nga historiku: formulari pa butona, llogaritësi pa veprim. Rezultati i vërtetë është mesazhi i ruajtur i konfirmimit.",
    message: "Shiko ndryshimin e çmimit.", composition: { root: "s", components: [{ id: "s", type: "stack", direction: "vertical", children: ["f", "c"] },
      { id: "f", type: "form", data: "price" }, { id: "c", type: "calculator", data: "discount" }] } },
  { key: "b15_calc_action", title: "4b · 15 Nga llogaritja te veprimi", question: "Sa del me 20% zbritje? Nëse më pëlqen, ndryshoje.", offer: { discount: DISCOUNT }, script: ok,
    note: "“Përgatit çmimin e ri” i dërgon serverit përllogaritjen dhe hyrjet; serveri e rillogarit vetë dhe kthen pamjen para → pas. Ndryshimi i përqindjes pas përgatitjes e heq atë.",
    message: "Me 15% zbritje çmimi del 2 040 ALL; ndrysho përqindjen dhe përgatite kur të duket mirë.", composition: one("discount", "calculator") },
  { key: "b16_composed", title: "4b · 16 Tregim + metrika + llogaritje", question: "Si po shkojnë shitjet e dhjetorit dhe sa më duhen për 300 mijë?", offer: { sold: NARRATIVE_SOLD, orders: NARRATIVE_ORDERS, target: TARGET }, script: ok,
    note: "Një përgjigje e kompozuar: prozë, dy metrika të verifikuara dhe llogaritësi i objektivit, ku vlera hipotetike shënohet si e tillë.",
    message: "Dhjetori po shkon më mirë se nëntori. Për 300 000 ALL të mbeten 114 000 ALL.", composition: { root: "s", components: [
      { id: "s", type: "stack", direction: "vertical", children: ["p1", "g", "p2", "c"] },
      { id: "p1", type: "prose", text: "Dhjetori po shkon më mirë se nëntori deri në këtë ditë." },
      { id: "g", type: "grid", columns: 2, children: ["m1", "m2"] },
      { id: "m1", type: "metric", data: "sold", delta: true }, { id: "m2", type: "metric", data: "orders", delta: true },
      { id: "p2", type: "prose", text: "Objektivi është vlera jote; ndryshoje për të parë sa duhet në ditë." },
      { id: "c", type: "calculator", data: "target" }] } },
  { key: "b17_fields", title: "4b · Shtojcë: të gjitha llojet e fushave", question: "(rast teknik)", offer: { other: CAMPAIGN_FORM }, script: { ...ok, prepare: "refuse", refusal: "SINTETIK: ky rast vetëm shfaq fushat." },
    note: "Zgjedhje, radio, numër, datë dhe periudhë, krahas tekstit, monedhës, entitetit dhe kutizës më sipër.",
    message: "Fushat e tjera.", composition: one("other", "form") },
];
