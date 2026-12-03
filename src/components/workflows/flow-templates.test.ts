import { describe, expect, it } from "vitest";
import { emptyVisualGraph, ownerProcessProblems, starterVisualGraph, validateVisualGraph } from "@/lib/workflows/visual/model";
import { addFlowTemplate, flowTemplateLabels } from "./flow-templates";

describe("manual flow templates", () => {
  it.each(["information", "support", "business_provision", "custom"] as const)("creates only the chosen %s flow for a new business", template => {
    const empty = emptyVisualGraph();
    expect(validateVisualGraph(empty).graph).toBeUndefined();
    const { graph, flow } = addFlowTemplate(empty, template, "chosen");
    expect(graph.flows).toEqual([flow]);
    expect(validateVisualGraph(graph).errors).toEqual([]);
    expect(ownerProcessProblems(graph)).toEqual([]);
    expect(empty).toMatchObject({ flows: [] });
  });
  it("offers no order, booking or order-status flow: those come from the products, services and calendar", () => {
    expect(Object.keys(flowTemplateLabels).sort()).toEqual(["business_provision", "custom", "information", "support"]);
  });

  it("keeps two knowledge flows separately selectable by identity", () => {
    const first = addFlowTemplate(starterVisualGraph(), "information", "info-first");
    const second = addFlowTemplate(first.graph, "information", "info-second");
    expect(second.flow.label).toBe("Informacion 3");
    expect(second.graph.flows.filter(flow => flow.kind === "information").map(flow => flow.id)).toEqual(["knowledge", first.flow.id, second.flow.id]);
    expect(validateVisualGraph(second.graph).errors).toEqual([]);
  });

  it.each(["information", "support", "custom"] as const)("keeps the %s template publishable", template => {
    const { graph } = addFlowTemplate(starterVisualGraph(), template, `new-${template}`);
    expect(validateVisualGraph(graph).errors).toEqual([]);
  });
});
