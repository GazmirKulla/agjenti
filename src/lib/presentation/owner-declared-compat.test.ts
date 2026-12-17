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
 * owner_declared in the stored-surface protocol, prepared but not released: this version reads it, the server never
 * stores it until STORED_EVIDENCE lists it, so a web tab still running an earlier version (whose EVIDENCE lacks it) is
 * never sent a surface it would reject. Mobile shows stored text only, never surfaces (agjenti-mobile renders
 * message.content).
 */
const BUSINESS = "22222222-2222-4222-8222-222222222222";
/** The evidence values every client deployed before this change accepts (protocol.ts EVIDENCE at 0a450983). */
const DEPLOYED = ["verified", "declared", "ai_interpretation"];
const surface = (evidence: string) => ({ type: "surface", version: 2, root: "m", components: [{ id: "m", type: "metric", data: "x", delta: false }],
  data: { x: { shape: "scalar", provenance: { reader: "assistant.reader.test", businessId: BUSINESS, generatedAt: "2026-12-17T10:00:00Z", partial: false, evidence },
    label: "Koha e dërgesës", unit: "count", value: 2 } } });

describe("owner_declared: read by this version, never stored before every client reads it", () => {
  it("this version's clients read a surface with owner_declared, labelled as the owner's, never as the customer's", () => {
    expect(readStoredSurface(surface("owner_declared")).ok).toBe(true);
    expect(EVIDENCE_LABEL.owner_declared).toBe("Deklaruar nga ti");
    expect(EVIDENCE_LABEL.owner_declared).not.toBe(EVIDENCE_LABEL.declared);
    expect(surfaceText(readStoredSurface(surface("owner_declared")).ok ? surface("owner_declared") as unknown as Surface : (null as never))).toContain(`(${EVIDENCE_TEXT.owner_declared})`);
  });

  it("the server never stores it yet: the surface is left out, the other blocks stay (the reply keeps its text)", () => {
    const sources = { type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Njohuri", value: null }] };
    const stored = storableBlocks([surface("owner_declared"), sources], BUSINESS);
    expect(stored.map(b => b.type)).toEqual(["metrics"]);
  });

  it("what may be stored is exactly what every deployed client accepts; released only by adding it to STORED_EVIDENCE", () => {
    expect([...STORED_EVIDENCE].sort()).toEqual([...DEPLOYED].sort());
    expect(EVIDENCE).toContain("owner_declared");
    expect(STORED_EVIDENCE).not.toContain("owner_declared");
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

  it("a records field with owner_declared is held back too", () => {
    const records = { type: "surface", version: 2, root: "t", components: [{ id: "t", type: "table", data: "r", fields: ["a"] }],
      data: { r: { shape: "records", provenance: { reader: "assistant.reader.test", businessId: BUSINESS, generatedAt: "2026-12-17T10:00:00Z", partial: false },
        label: "Njohuritë", entity: "product", total: 1, fields: [{ key: "a", label: "A", type: "text", evidence: "owner_declared" }],
        rows: [{ handle: "r1", id: "11111111-1111-4111-8111-111111111111", values: { a: "x" } }] } } };
    expect(readStoredSurface(records).ok).toBe(true);
    expect(storableBlocks([records], BUSINESS)).toEqual([]);
  });

  it("a client that does not know an evidence value shows the stored text in the surface's place: nothing is lost", () => {
    // What a tab running an older version does with owner_declared: its schema rejects the value, as this version rejects
    // one it does not know. The stored text (the surface's own text form, with its class) is then shown whole.
    const sources = { type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. Njohuri: Dërgesa", value: null, note: "Deklaruar nga ti" }] };
    // Stored with a released value, then read by a client that does not know it (the same path, whatever the value).
    const stored = formatOwnerReply("Dërgesa zgjat 2 ditë.", [surface("declared") as never, sources as never], BUSINESS);
    expect(stored.blocks).toHaveLength(2);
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
