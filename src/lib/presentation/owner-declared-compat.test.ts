import { describe, expect, it } from "vitest";
import { EVIDENCE, STORED_EVIDENCE, type Surface } from "./protocol";
import { readStoredSurface } from "./validate";
import { EVIDENCE_LABEL, EVIDENCE_TEXT } from "./fields";
import { parseBlocks, storableBlocks } from "@/lib/business-assistant/blocks";
import { surfaceText } from "./text";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { formatOwnerReply } from "@/lib/business-assistant/format-reply";

/**
 * owner_declared in the stored-surface protocol, released (STORED_EVIDENCE lists it): this version reads and stores it.
 * A web tab still running an earlier version (whose EVIDENCE lacks it) rejects such a surface and shows the reply's
 * stored text whole in its place, so nothing is lost. Mobile shows stored text only, never surfaces (agjenti-mobile
 * renders message.content).
 */
const BUSINESS = "22222222-2222-4222-8222-222222222222";
/** The evidence values every client deployed before this change accepts (protocol.ts EVIDENCE at 0a450983). */
const DEPLOYED = ["verified", "declared", "ai_interpretation"];
const surface = (evidence: string) => ({ type: "surface", version: 2, root: "m", components: [{ id: "m", type: "metric", data: "x", delta: false }],
  data: { x: { shape: "scalar", provenance: { reader: "assistant.reader.test", businessId: BUSINESS, generatedAt: "2026-12-17T10:00:00Z", partial: false, evidence },
    label: "Koha e dërgesës", unit: "count", value: 2 } } });

describe("owner_declared: read and stored by this version; an older client falls back to the stored text", () => {
  it("this version's clients read a surface with owner_declared, labelled as the owner's, never as the customer's", () => {
    expect(readStoredSurface(surface("owner_declared")).ok).toBe(true);
    expect(EVIDENCE_LABEL.owner_declared).toBe("Deklaruar nga ti");
    expect(EVIDENCE_LABEL.owner_declared).not.toBe(EVIDENCE_LABEL.declared);
    expect(surfaceText(readStoredSurface(surface("owner_declared")).ok ? surface("owner_declared") as unknown as Surface : (null as never))).toContain(`(${EVIDENCE_TEXT.owner_declared})`);
  });

  it("released: the server stores a surface with owner_declared beside the other blocks", () => {
    const sources = { type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Njohuri", value: null }] };
    const stored = storableBlocks([surface("owner_declared"), sources], BUSINESS);
    expect(stored.map(b => b.type)).toEqual(["surface", "metrics"]);
    expect(parseBlocks(stored)).toEqual(stored);
  });

  it("what may be stored is what earlier clients accepted plus owner_declared, and nothing this version cannot read", () => {
    expect([...STORED_EVIDENCE].sort()).toEqual([...DEPLOYED, "owner_declared"].sort());
    for (const value of STORED_EVIDENCE) expect(EVIDENCE).toContain(value);
  });

  it("existing stored surfaces (verified, declared, AI, none) are stored and read exactly as before", () => {
    for (const evidence of DEPLOYED) {
      const stored = storableBlocks([surface(evidence)], BUSINESS);
      expect(stored).toHaveLength(1);
      expect(parseBlocks(stored)).toEqual(stored);
    }
    const plain = surface("verified") as { data: { x: { provenance: Record<string, unknown> } } };
    delete plain.data.x.provenance.evidence;
    expect(storableBlocks([plain], BUSINESS)).toHaveLength(1);
  });

  it("a records field with owner_declared is stored too", () => {
    const records = { type: "surface", version: 2, root: "t", components: [{ id: "t", type: "table", data: "r", fields: ["a"] }],
      data: { r: { shape: "records", provenance: { reader: "assistant.reader.test", businessId: BUSINESS, generatedAt: "2026-12-17T10:00:00Z", partial: false },
        label: "Njohuritë", entity: "product", total: 1, fields: [{ key: "a", label: "A", type: "text", evidence: "owner_declared" }],
        rows: [{ handle: "r1", id: "11111111-1111-4111-8111-111111111111", values: { a: "x" } }] } } };
    expect(readStoredSurface(records).ok).toBe(true);
    expect(storableBlocks([records], BUSINESS)).toHaveLength(1);
  });

  it("a client that does not know an evidence value shows the stored text in the surface's place: nothing is lost", () => {
    // What a tab running an older version does with owner_declared: its schema rejects the value, as this version rejects
    // one it does not know. The stored text (the surface's own text form, with its class) is then shown whole.
    const sources = { type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Njohuri: Dërgesa", value: null, note: "Deklaruar nga ti" }] };
    // Stored with a released value, then read by a client that does not know it (the same path, whatever the value).
    const stored = formatOwnerReply("Dërgesa zgjat 2 ditë.", [surface("declared") as never, sources as never], BUSINESS);
    expect(stored.blocks).toHaveLength(2);
    // An older tab's schema rejects owner_declared exactly as this version rejects a value it does not know.
    const unknown = JSON.parse(JSON.stringify(stored.blocks).replace(/"evidence":"declared"/g, '"evidence":"some_future_class"'));
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: stored.message, blocks: unknown, slug: "zana" }));
    expect(html).not.toContain("presentation-surface");
    expect(html).toContain("Koha e dërgesës (deklaruar nga klienti): 2");
    expect(html).toContain("Dërgesa zgjat 2 ditë.");
    expect(html).toContain("1. Njohuri: Dërgesa");
    // This version, knowing the value, shows the surface and not the repeated text.
    const known = renderToStaticMarkup(createElement(AssistantMessageBody, { content: stored.message, blocks: stored.blocks, slug: "zana" }));
    expect(known).toContain("presentation-surface");
    expect(known).toContain("Deklaruar nga klienti");
    expect(known).not.toContain("(deklaruar nga klienti): 2");
  });
});
