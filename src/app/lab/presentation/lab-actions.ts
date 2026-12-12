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
import { describeCalculation, type CalculationDescriptor } from "@/lib/business-assistant/calculation-reader";
import { calculationDataset, formDataset } from "@/lib/business-assistant/action-datasets";
import { operationForm } from "@/lib/business-assistant/operation-forms";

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

const P1 = "5e7e7e7e-0000-4000-8000-000000000201", P5 = "5e7e7e7e-0000-4000-8000-000000000205";
const verified = (value: number, ref?: { type: "product"; id: string }) => ({ value, source: "verified" as const, ...(ref ? { ref } : {}) });
const supposed = (value: number | null) => ({ value, source: "hypothetical" as const });
// The production descriptor (calculation-reader.ts) and the production adapter to the protocol (action-datasets.ts),
// with the shared calculators: only the numbers are invented.
const DISCOUNT_CALC = describeCalculation("discount", "ALL", { price: verified(2400, { type: "product", id: P1 }), percent: supposed(15) },
  { operation: "product.edit", field: "price_amount", output: "discounted_price", target: P1 });
const DISCOUNT: Dataset = calculationDataset(DISCOUNT_CALC, at("synthetic.calculation"), "Puzzle me personazhe");
const MARGIN: Dataset = calculationDataset(describeCalculation("margin", "ALL", { price: verified(1200, { type: "product", id: P5 }), cost: supposed(700) }), at("synthetic.calculation"), "Kupë me foto");
const TARGET: Dataset = calculationDataset(describeCalculation("target", "ALL", { target: supposed(300000), achieved: verified(186000), average_order: verified(2514.86), unit_price: supposed(null) }), at("synthetic.calculation"));
const QUANTITY: Dataset = calculationDataset(describeCalculation("quote", "ALL", { quantity: supposed(20), unit_price: verified(900, { type: "product", id: P1 }), percent: supposed(10) }), at("synthetic.calculation"), "Kornizë druri");
/** The signed descriptors the live reply would carry, here unsigned: the lab's adapter never sends them anywhere. */
export const LAB_CALCULATIONS: Record<string, CalculationDescriptor> = { discount: DISCOUNT_CALC };

const CURRENCIES = ["ALL", "EUR", "USD"];
// The production form descriptor (operation-forms.ts, from the operation catalog) and adapter (action-datasets.ts).
const PRODUCT_FORM: Dataset = formDataset(operationForm("product.create", { name: "Kalendar 2027", description: "Kalendar muri me 12 foto të personalizuara.", price_amount: 1500, currency: "ALL", is_active: false }, { currencies: CURRENCIES }), at("synthetic.operation_form"));
const KNOWLEDGE_FORM: Dataset = formDataset(operationForm("knowledge.save", { title: "Orari për festat", is_active: true }, { currencies: [] }), at("synthetic.operation_form"));
const PRICE_FORM: Dataset = formDataset(operationForm("product.edit", { name: "Puzzle me personazhe", price_amount: "2600.00", currency: "ALL", is_active: true }, { currencies: CURRENCIES, target: P1 }), at("synthetic.operation_form"));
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
    note: "Çmimi është i verifikuar, përqindja e supozuar. Rrëshqitësi dhe fusha numerike janë e njëjta vlerë; rezultati llogaritet nga regjistri i përbashkët (lib/calculations), si në Asistent.",
    message: "Me 15% zbritje, puzzle-i del 2 040 ALL.", composition: one("discount", "calculator") },
  { key: "b2_margin", title: "4b · 2 Marzhi me kosto të ndryshueshme", question: "Sa fitoj për një kupë nëse kostoja është 700 lekë?", offer: { margin: MARGIN }, script: ok,
    note: "Kostoja është e pronarit (hipotetike). Kosto mbi çmimin jep fitim negativ; çmim zero jep marzh të padisponueshëm.",
    message: "Me kosto 700 ALL, fitimi bruto është 500 ALL për copë.", composition: one("margin", "calculator") },
  { key: "b3_target", title: "4b · 3 Objektivi i shitjeve", question: "Sa porosi më duhen për të arritur 300 mijë këtë muaj?", offer: { target: TARGET }, script: ok,
    note: "Vlera e porosive dhe mesatarja janë të verifikuara (analitika); objektivi ndryshohet. Çmimi për njësi mungon: rezultati i tij mbetet i padisponueshëm, pa u shpikur.",
    message: "Të mbeten 114 000 ALL, rreth 46 porosi me vlerën mesatare të këtij muaji.", composition: one("target", "calculator") },
  { key: "b4_quantity", title: "4b · 4 Çmimi për sasi", question: "Sa del oferta për 20 korniza me 10% zbritje?", offer: { quantity: QUANTITY }, script: ok,
    note: "Dy hyrje të ndryshueshme. Asnjë veprim: oferta nuk ndryshon asgjë te biznesi.",
    message: "20 korniza me 10% zbritje dalin 16 200 ALL.", composition: one("quantity", "calculator") },
  { key: "b5_product_form", title: "4b · 5 Formular produkti", question: "Shto një produkt të ri: Kalendar 2027, 1500 lekë.", offer: { product: PRODUCT_FORM }, script: ok,
    note: "Fushat vijnë nga përkufizimi i operacionit product.create. Dërgimi përgatit ndryshimin në server; dialogu është ai ekzistues.",
    message: "Plotësova atë që më dhe; kontrolloje dhe shiko produktin para se të ruhet.", composition: one("product", "form") },
  { key: "b6_knowledge_form", title: "4b · 6 Formular njohurie", question: "Dua të shtoj orarin e festave te njohuritë.", offer: { knowledge: KNOWLEDGE_FORM }, script: ok,
    note: "Përmbajtja është e detyrueshme: shfletuesi e kërkon para dërgimit, serveri vendos.",
    message: "Shkruaj orarin; e shikon para se të ruhet.", composition: one("knowledge", "form") },
  { key: "b7_validation", title: "4b · 7 Gabim validimi nga serveri", question: "Shto një produkt me emrin A.", script: { ...ok, prepare: "refuse", refusal: "Vendos emrin e produktit (të paktën 2 karaktere)." },
    offer: { product: { ...PRODUCT_FORM, fields: (PRODUCT_FORM as Extract<Dataset, { shape: "form" }>).fields.map(f => f.key === "name" ? { ...f, value: "A" } : f) } },
    note: "Shfletuesi lejon dërgimin; serveri e refuzon me mesazhin e shkruesit të produkteve. Formulari mbetet draft me vlerat e pronarit. Asnjë rregull i dytë validimi në klient.",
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
    note: "E njëjta përgjigje e lexuar nga historiku: formulari pa butona, llogaritësi me vlerat e serverit pa kontrolle dhe pa veprim. Rezultati i vërtetë është mesazhi i ruajtur i konfirmimit.",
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
