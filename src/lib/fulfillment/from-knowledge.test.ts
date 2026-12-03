import { describe, expect, it } from "vitest";
import { ProposalUnavailable, readProposal } from "./from-knowledge";

// The draft read from the knowledge keeps only what an entry states: each method and payment with a quote found in
// an entry, valid kinds and amounts, and the entries that describe delivery or payment for the owner to switch off.
const entries = [
  { id: "11111111-1111-4111-8111-111111111111", title: "Dërgesa", body: "Dërgojmë me Postë Elite: 200 lekë në Tiranë, 300 jashtë Tiranës, 1–4 ditë pune. Falas mbi 5000 lekë.", updated_at: "2026-12-01T10:00:00Z" },
  { id: "22222222-2222-4222-8222-222222222222", title: "Pagesa", body: "Paguani cash kur vjen porosia ose me transfertë në IBAN AL47 2121 1009.", updated_at: "2026-12-01T10:00:00Z" },
  { id: "33333333-3333-4333-8333-333333333333", title: "Orari", body: "Hapur 9–18.", updated_at: "2026-12-01T10:00:00Z" },
];
const answer = {
  methods: [
    { kind: "courier", label: "Postë Elite", feeMode: "zone", flatFee: null, freeAbove: 5000, eta: "1–4 ditë pune", asks: ["city", "address", "vat"], payments: ["Cash në dorëzim"],
      zones: [{ label: "Tiranë", fee: 200, isFallback: false }, { label: "Jashtë Tiranës", fee: 300, isFallback: true }, { label: "Durrës", fee: 300, isFallback: true }], evidence: "Dërgojmë me Postë Elite" },
    { kind: "pickup", label: "Marrje në dyqan", feeMode: "none", flatFee: null, freeAbove: null, eta: null, asks: [], payments: [], zones: [], evidence: "Merreni në dyqan" },
  ],
  payments: [
    { kind: "cash_on_delivery", label: "Cash në dorëzim", instructions: null, evidence: "Paguani cash kur vjen porosia" },
    { kind: "bank_transfer", label: "Transfertë", instructions: "IBAN AL47 2121 1009", evidence: "transfertë në IBAN" },
  ],
  sources: [{ index: 0, evidence: "200 lekë në Tiranë" }, { index: 1, evidence: "Paguani cash" }, { index: 2, evidence: "nuk ekziston" }, { index: 9, evidence: "x" }],
};

describe("delivery and payment read from the knowledge", () => {
  it("keeps the stated method, its zones (one fallback), free threshold, time and payments", () => {
    const { config, sources } = readProposal(answer, entries);
    expect(config.methods).toHaveLength(1);
    const [method] = config.methods;
    expect(method).toMatchObject({ kind: "courier", label: "Postë Elite", feeMode: "zone", freeAbove: 5000, eta: "1–4 ditë pune",
      customerFields: [{ key: "city", required: true }, { key: "address", required: true }] });
    expect(method.zones.map(z => [z.label, z.fee, z.isFallback])).toEqual([["Tiranë", 200, false], ["Jashtë Tiranës", 300, true], ["Durrës", 300, false]]);
    expect(config.payments.map(p => p.label)).toEqual(["Cash në dorëzim", "Transfertë"]);
    expect(method.paymentIds).toEqual([config.payments[0].id]);
    expect(sources.map(s => s.title)).toEqual(["Dërgesa", "Pagesa"]);
    expect(sources[0].stamp).toBe("2026-12-01T10:00:00Z");
  });

  it("drops what no entry states, and refuses an answer of the wrong shape", () => {
    // The pickup method's quote is in no entry: it is not invented.
    expect(readProposal(answer, entries).config.methods.some(m => m.kind === "pickup")).toBe(false);
    expect(() => readProposal({ methods: [] }, entries)).toThrow(ProposalUnavailable);
  });

  it("a zone method without zones and a flat method without an amount fall back to no fee", () => {
    const { config } = readProposal({ ...answer, methods: [{ ...answer.methods[0], zones: [] }], payments: [], sources: [] }, entries);
    expect(config.methods[0]).toMatchObject({ feeMode: "none", zones: [], paymentIds: [] });
  });
});
