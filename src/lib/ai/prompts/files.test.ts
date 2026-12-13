import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { expect, it } from "vitest";
import { capabilityRegistry } from "@/lib/capabilities/registry";
import { businessCapabilities } from "@/lib/registry/business-capabilities";
import { listPromptFiles, parsePromptFile, placeholders, prompt } from "./files";

it("reads the description and keeps the prompt text exactly", () => {
  const file = parsePromptFile("x", "---\ntitulli: Prova\nperdorimi: Për testin\n---\n Rreshti i parë\n\nRreshti {{emri}} \n");
  expect(file.meta).toEqual({ titulli: "Prova", perdorimi: "Për testin" });
  expect(file.body).toBe(" Rreshti i parë\n\nRreshti {{emri}} ");
  expect(placeholders(file.body)).toEqual(["emri"]);
});

it("refuses a prompt with a part left unfilled", () => {
  expect(() => prompt("katalogu/importi-csv")).toThrow(/mungon fushat/);
  expect(prompt("katalogu/importi-csv", { fushat: "name, sku" })).toContain("name, sku");
});

it("has a described file for every prompt the code reads, and no unused file", () => {
  const files = listPromptFiles();
  expect(files.length).toBeGreaterThanOrEqual(30);
  for (const file of files) {
    expect(file.meta.titulli, file.path).toBeTruthy();
    expect(file.meta.perdorimi, file.path).toBeTruthy();
    expect(file.body.trim().length, file.path).toBeGreaterThan(50);
  }
  const source = execSync("grep -rhoE 'prompts?\\(\"[a-z0-9/-]+\"|\"(agjenti-i-klienteve|asistenti|udhezimet|burimet|katalogu|onboarding|trajnimi|fushatat)/[a-z0-9/-]+\"' src --include=*.ts").toString();
  const used = new Set([...source.matchAll(/"([a-z0-9-]+\/[a-z0-9/-]+)"/g)].map((match) => match[1]));
  expect(files.map((file) => file.path).filter((path) => !used.has(path))).toEqual([]);
  for (const path of used) expect(() => readFileSync(`prompts/${path}.md`), path).not.toThrow();
});

// A capability's limits live in its registry description, which reaches the model as data; a prompt that names a
// capability must name one that exists, and one it calls unsupported must still be missing. Otherwise the prompt
// and the registry tell the model two different things (an order once "held one product" in the prompt only).
const known = new Set([...Object.keys(capabilityRegistry), ...Object.keys(businessCapabilities)]);
/** Keys the prompts name as unsupported. */
const unsupported = ["customer.create", "lead.capture", "quote.create", "inventory.check", "back_in_stock.notify", "schedule.trigger"];
/** Fields of the model's input whose name starts like a capability area; they are data, not capabilities. */
const dataPaths = ["business.profile", "business.prospect", "business.fulfillment", "business.availability", "product.workflow_id", "service.booking", "selling.primary", "selling.secondary", "selling.link"];

it("names only capabilities the registries have, and keeps the unsupported ones unsupported", () => {
  const areas = new Set([...known].map(key => key.split(".")[0]));
  const named = new Map<string, string>();
  for (const file of listPromptFiles())
    for (const [token, area] of file.body.matchAll(/\b([a-z][a-z_]*)\.[a-z][a-z_]*(?:\.[a-z][a-z_]*)?\b/g))
      if (areas.has(area)) named.set(token, file.path);
  const unknown = [...named].filter(([token]) => !known.has(token) && !dataPaths.includes(token)).map(([token, path]) => `${token} (${path})`);
  expect(unknown).toEqual([]);
  for (const path of dataPaths) expect(named.has(path), path).toBe(true);

  const texts = listPromptFiles().map(file => file.body).join("\n");
  for (const key of unsupported) {
    expect(known.has(key), key).toBe(false);
    expect(texts.includes(key), key).toBe(true);
  }
});
