import { describe, expect, it } from "vitest";
import { actionCatalog } from "@/lib/actions/catalog";
import { operationCatalog } from "@/lib/actions/operations/catalog";
import { actions } from "@/lib/business-assistant/model";
import { assistantCapabilityIds, capabilities } from "@/lib/tracking/capabilities";

/**
 * The catalogs each module read before the registry existed, kept as a snapshot taken from them before the move
 * (2026-12-03). Deriving them from the registry must not change a key, its order, a permission, a model-facing text
 * or a tracking id. A deliberate change to a capability updates the snapshot in the same change (`vitest -u`).
 */
describe("business capability registry", () => {
  it("derives the action, operation and Assistant catalogs and their tracking unchanged", async () => {
    const assistant = Object.fromEntries(Object.entries(capabilities).filter(([, spec]) => spec.agent === "assistant"));
    const derived = { actionCatalog, operationCatalog, actions, assistantCapabilityIds, assistant };
    await expect(JSON.stringify(derived, null, 2)).toMatchFileSnapshot("__snapshots__/business-capabilities.json");
  });
});
