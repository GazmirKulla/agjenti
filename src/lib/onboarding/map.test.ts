import { expect, it } from "vitest";
import {
  onboardingLinks,
  profileLinkRows,
  questionLabel,
  wizardSteps,
} from "./map";

it("lists wizard steps in dependency order", () => {
  const steps = wizardSteps();
  expect(steps.map((step) => step.key)).toEqual([
    "businessType",
    "productType",
    "useCases",
    "productCount",
    "messageVolume",
  ]);
  // The agent's abilities follow from the use cases; they are not asked.
  expect(steps.some((step) => step.key === "aiMode")).toBe(false);
});

it("describes conditional links between questions", () => {
  const edges = onboardingLinks().map((link) => `${link.from}->${link.to}`);
  expect(edges).not.toContain("businessType->productType");
  expect(edges).toContain("useCases->aiMode");
  expect(edges).toContain("productType->useCases");
});

it("maps use-case capabilities per business profile", () => {
  const ecommerce = profileLinkRows().find(
    (row) => row.businessType === "ecommerce",
  );
  expect(ecommerce).toBeTruthy();
  expect(ecommerce!.offerings.some(([value]) => value === "standard")).toBe(
    true,
  );
  const sales = ecommerce!.useCaseCapabilityLinks.find(
    (row) => row.useCase[0] === "sales",
  );
  expect(sales?.capabilities.map(([value]) => value)).toContain(
    "recommend_products",
  );
  expect(questionLabel("useCases")).toBe("Çfarë do të bëjë agjenti për biznesin tënd");
});

it("links each step only to steps that are asked", () => {
  const steps = wizardSteps();
  const keys = new Set(steps.map((step) => step.key));
  for (const step of steps)
    for (const key of [...step.influencedBy, ...step.influences])
      expect(keys.has(key)).toBe(true);
});
