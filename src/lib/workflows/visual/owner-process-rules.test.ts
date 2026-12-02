import { expect, it } from "vitest";
import { automaticOnlyNodeKinds, bookingCreationProblems, ownerProcessProblems } from "./model";
import type { VisualGraph } from "./types";

const graph = (kind: string, flowKind = "support") => ({ version: 2, name: "Owner", edges: [],
  nodes: [{ id: "start", kind: "start" }, { id: "step", kind }, { id: "end", kind: "end" }],
  flows: [{ id: "f", kind: flowKind, label: "F", entryNodeId: "step", nodeIds: ["step"] }] }) as unknown as VisualGraph;

it("refuses booking steps and booking flows in an owner's workflow, as it refuses orders", () => {
  expect(bookingCreationProblems(graph("booking"))).toEqual([{ nodeId: "step", message: expect.stringContaining("shërbimet dhe kalendari") }]);
  expect(bookingCreationProblems(graph("booking_manage"))).toHaveLength(1);
  expect(bookingCreationProblems(graph("knowledge", "booking"))).toEqual([{ message: expect.stringContaining("Rezervimet") }]);
  expect(ownerProcessProblems(graph("product"))).toEqual([{ nodeId: "step", message: expect.stringContaining("Porositë") }]);
});

it("keeps what a custom procedure needs: a complaint looks up the order and hands off to staff", () => {
  expect(ownerProcessProblems(graph("order_status"))).toEqual([]);
  expect(ownerProcessProblems(graph("handoff"))).toEqual([]);
  expect([...automaticOnlyNodeKinds].sort()).toEqual(["booking", "booking_manage", "product"]);
});
