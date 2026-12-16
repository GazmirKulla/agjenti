import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { READER_CONTRACTS } from "./reader-contracts";
import { METRICS } from "./analytics/catalog";
import { features } from "./feature-switches";

/**
 * P0.3 (docs/research/business-assistant-information-coverage-audit.md §17): a customer's buying interest (the lead
 * status and its interest note) was removed on 2026-12-12 (24031037, 20261221130000_drop_leads). What the Assistant is
 * told must not promise it: the reader contracts, the metric catalog and the main prompt describe only what is read.
 * Product interest (products.presented/referenced/requested) and the turn's with_interest flag are still recorded and
 * stay described.
 */
const root = process.cwd();
const prompt = readFileSync(join(root, "prompts/asistenti/prompti-kryesor.md"), "utf8");
const entityReaders = readFileSync(join(root, "src/lib/business-assistant/entity-readers.ts"), "utf8");

it("the customer reader's contract promises only what readCustomerDetail reads", () => {
  expect(READER_CONTRACTS.customer_detail.about).not.toMatch(/interest/i);
  // The reader itself reads no interest or lead.
  expect(entityReaders).not.toMatch(/lead_|interest_note|lead_status/);
});

it("the main prompt no longer describes buying interest as something the Assistant counts", () => {
  expect(prompt).not.toMatch(/buying interest/i);
  // The rule against turning separate counts into a conversion rate stays.
  expect(prompt).toMatch(/never turn separate counts of interest, questions and orders into a conversion rate/);
});

it("no metric counts customers by buying interest, and product interest stays available", () => {
  expect(Object.keys(METRICS)).not.toContain("interest.customers");
  for (const key of ["products.presented", "products.referenced", "products.requested"] as const) expect(METRICS[key].status).toBe("available");
});

it("the Agent's daily check no longer promises interested customers it stopped looking for", () => {
  expect(features.attention_detectors.summary).not.toMatch(/interesuar/);
});
