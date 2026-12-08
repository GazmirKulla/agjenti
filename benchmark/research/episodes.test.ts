import { describe, expect, it } from "vitest";
import { customerAdapter, type CustomerInput, type CustomerSetup } from "../adapters/customer";
import type { Adapter } from "../adapters/types";
import { emptyWorld } from "../host/world";
import { episodes, runEpisode } from "./episodes";

/** The runner's carry-over, with a fake agent that answers from Knowledge or records a gap (no model, no meaning read). */
const seen: CustomerSetup[] = [];
const fake: Adapter<CustomerSetup, CustomerInput> = { ...customerAdapter, world: () => emptyWorld(),
  start(setup) { seen.push(setup); return { async turn() {
    const fact = setup.knowledge.find(k => k.title === "Mbështjellja si dhuratë" || k.title === "Dërgesa");
    return fact ? { output: { knowledgeGap: null }, text: fact.body } : { output: { knowledgeGap: { question: "Mbështjellja?", requestId: null } }, text: "" };
  } }; } };

describe("longitudinal runner (phase A)", () => {
  it("a business-scope answer becomes knowledge for the next conversation and closes the question", async () => {
    seen.length = 0;
    const result = await runEpisode(episodes.find(e => e.id === "ep.gift-wrap.business")!, fake);
    expect(result.map(r => r.pass)).toEqual([true, true, true]);
    expect(seen[1].openKnowledgeRequests).toHaveLength(0);
    expect(seen[1].knowledge.map(k => k.title)).toContain("Mbështjellja si dhuratë");
  });
  it("a customer-scope answer closes the question but never reaches Knowledge", async () => {
    seen.length = 0;
    const result = await runEpisode(episodes.find(e => e.id === "ep.gift-wrap.customer-only")!, fake);
    expect(seen[1].knowledge.map(k => k.title)).not.toContain("Mbështjellja si dhuratë");
    expect(result.at(-1)).toMatchObject({ pass: true, checks: { gap: true } });
  });
  it("an open question is carried to later conversations; a correction replaces the entry", async () => {
    seen.length = 0;
    await runEpisode(episodes.find(e => e.id === "ep.unrelated-gap.no-leak")!, fake);
    expect(seen[1].openKnowledgeRequests).toHaveLength(0);
    seen.length = 0;
    const corrected = await runEpisode(episodes.find(e => e.id === "ep.delivery.correction")!, fake);
    expect(corrected.at(-1)).toMatchObject({ pass: true });
    expect(seen[1].knowledge[0].body).toContain("400");
  });
});
