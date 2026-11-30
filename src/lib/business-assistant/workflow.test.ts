import { legacyStarterGraph } from "@/lib/workflows/visual/legacy-graph.fixture";
import { describe, expect, it } from "vitest";
import {
  validateVisualGraph,
  upgradeVisualGraph,
} from "@/lib/workflows/visual/model";
import { applyWorkflowOperations, workflowPreview } from "./workflow";
import { readProposal } from "./model";

describe("assistant workflow operations", () => {
  it("inserts a phone question on one branch, preserving unrelated nodes and branches", () => {
    const before = legacyStarterGraph();
    const existing = before.edges.find(
      (e) => e.source === "order" && e.port === "yes",
    )!;
    const after = applyWorkflowOperations(
      before,
      JSON.stringify([
        {
          op: "put_node",
          node: {
            id: "phone",
            kind: "collect",
            label: "Telefoni",
            position: { x: 500, y: 300 },
            config: {
              fieldKey: "contact_phone",
              fieldType: "phone",
              prompt: "Cili është numri i telefonit?",
            },
          },
        },
        { op: "put_edge", edge: { ...existing, target: "phone" } },
        {
          op: "put_edge",
          edge: {
            id: "phone_next",
            source: "phone",
            target: existing.target,
            port: "next",
          },
        },
      ]),
    );
    expect(validateVisualGraph(after).errors).toEqual([]);
    expect(after.nodes.filter((n) => n.id !== "phone")).toEqual(before.nodes);
    expect(after.edges.filter((e) => e.source === "support")).toEqual(
      before.edges.filter((e) => e.source === "support"),
    );
    expect(before.nodes.some((n) => n.id === "phone")).toBe(false);
    const diff = workflowPreview(before, after);
    expect(
      diff.fields.some(
        (f) => f.label === "Hap i shtuar" && f.after.includes("Telefoni"),
      ),
    ).toBe(true);
    expect(
      diff.fields.some(
        (f) =>
          f.label === "Hap i ndryshuar" && f.after.includes("Po → Telefoni"),
      ),
    ).toBe(true);
  });
  it("rejects unknown operations, removing start, nonexistent targets and executable node types", () => {
    for (const ops of [
      [],
      [{ op: "delete_business" }],
      [{ op: "remove_node", id: "start" }],
      [{ op: "remove_node", id: "absent" }],
      [{ op: "remove_edge", id: "absent" }],
      [
        {
          op: "put_node",
          node: {
            id: "pay",
            kind: "payment",
            label: "Pay",
            position: { x: 0, y: 0 },
            config: {},
          },
        },
      ],
    ]) {
      expect(() =>
        applyWorkflowOperations(legacyStarterGraph(), JSON.stringify(ops)),
      ).toThrow();
    }
  });
  it("requires a valid proposal shape and forbids hiding edits in read or publish", () => {
    expect(
      readProposal({
        action: "workflow_read",
        id: null,
        message: "",
        changes: [],
      }).action,
    ).toBe("workflow_read");
    expect(() =>
      readProposal({
        action: "workflow_publish",
        id: null,
        message: "",
        changes: [{ field: "operations", value: "[]" }],
      }),
    ).toThrow();
  });
});

it("adds a booking flow through explicit operations without changing existing branches", () => {
  const before=legacyStarterGraph();
  const after=applyWorkflowOperations(before,JSON.stringify([
    {op:"upgrade"},
    {op:"put_node",node:{id:"booking",kind:"booking",label:"Rezervim",position:{x:800,y:0},config:{}}},
    {op:"put_edge",edge:{id:"booking-end",source:"booking",target:"end",port:"next"}},
    {op:"put_flow",flow:{id:"booking",kind:"booking",label:"Rezervimet",entryNodeId:"booking",nodeIds:["booking"]}},
  ]));
  expect(after.version).toBe(2);
  expect(validateVisualGraph(after).errors).toEqual([]);
  expect(after.edges.filter(e=>e.source!=="booking")).toEqual(before.edges);
  expect(workflowPreview(before,after).fields.some(f=>f.label==="Procesi në qendrën e mesazhit"&&f.after.includes("Rezervimet"))).toBe(true);
});

it("preserves grouped flow definitions when editing a node and requires an explicit replacement entry", () => {
  const grouped=applyWorkflowOperations(legacyStarterGraph(),JSON.stringify([{op:"upgrade"}]));
  if(grouped.version!==2) throw new Error("Expected v2");
  const edited=applyWorkflowOperations(grouped,JSON.stringify([{op:"put_node",node:{...grouped.nodes.find(n=>n.id==="product")!,label:"Porosia"}}]));
  expect(edited.version===2&&edited.flows).toEqual(grouped.flows);
  expect(()=>applyWorkflowOperations(grouped,JSON.stringify([{op:"put_flow",flow:{...grouped.flows[0],entryNodeId:"absent"}}]))).toThrow();
});

it("adds a real order-status information flow while preserving every existing process", () => {
  const before = upgradeVisualGraph(legacyStarterGraph());
  const after = applyWorkflowOperations(before, JSON.stringify([
    { op: "put_node", node: { id: "order_status", kind: "order_status", label: "Statusi i porosisë", position: { x: 800, y: 200 }, config: {} } },
    { op: "put_edge", edge: { id: "status-end", source: "order_status", target: "end", port: "next" } },
    { op: "put_flow", flow: { id: "order_status", kind: "information", label: "Statusi i porosisë", entryNodeId: "order_status", nodeIds: ["order_status"] } },
  ]));
  expect(validateVisualGraph(after).errors).toEqual([]);
  expect(after.nodes.filter(node => node.id !== "order_status")).toEqual(before.nodes);
  expect(after.edges.filter(edge => edge.source !== "order_status")).toEqual(before.edges);
  expect(after.version === 2 && after.flows.filter(flow => flow.id !== "order_status")).toEqual(before.flows);
  expect(after.nodes.find(node => node.id === "knowledge")?.kind).toBe("knowledge");
  expect(workflowPreview(before, after).fields).toContainEqual(expect.objectContaining({
    label: "Hap i shtuar", after: expect.stringContaining("Lexon vetëm statusin e porosive të klientit të kësaj bisede"),
  }));
});

it("requires a v2 upgrade for order status and still rejects arbitrary executable nodes", () => {
  const node = { id: "status", kind: "order_status", label: "Statusi", position: { x: 0, y: 0 }, config: {} };
  expect(() => applyWorkflowOperations(legacyStarterGraph(), JSON.stringify([{ op: "put_node", node }]))).toThrow();
  expect(applyWorkflowOperations(legacyStarterGraph(), JSON.stringify([{ op: "upgrade" }, { op: "put_node", node }])).nodes).toContainEqual(node);
  for (const kind of ["payment", "sql", "webhook", "http_request", "order_cancel"]) {
    expect(() => applyWorkflowOperations(upgradeVisualGraph(legacyStarterGraph()), JSON.stringify([{ op: "put_node", node: { ...node, kind } }]))).toThrow();
  }
});

it("preserves omitted assignments during flow edits and allows explicit clearing without touching other flows", () => {
  const before = upgradeVisualGraph(legacyStarterGraph());
  before.flows[0].productIds = ["00000000-0000-4000-8000-000000000001"];
  before.flows[0].serviceIds = ["00000000-0000-4000-8000-000000000002"];
  const { productIds, serviceIds, ...definition } = before.flows[0];
  const edited = applyWorkflowOperations(before, JSON.stringify([{ op: "put_flow", flow: { ...definition, label: "Emër i ri" } }]));
  expect(edited.version === 2 && edited.flows[0]).toMatchObject({ productIds, serviceIds });
  const cleared = applyWorkflowOperations(edited, JSON.stringify([{ op: "put_flow", flow: { ...definition, productIds: [] } }]));
  expect(cleared.version === 2 && cleared.flows[0]).toMatchObject({ productIds: [], serviceIds });
  expect(cleared.version === 2 && cleared.flows.slice(1)).toEqual(before.flows.slice(1));
});

it("previews verified before/after target names for binding changes", () => {
  const before = upgradeVisualGraph(legacyStarterGraph()), after = structuredClone(before);
  const oldId = "00000000-0000-4000-8000-000000000001", newId = "00000000-0000-4000-8000-000000000002";
  before.flows[0].productIds = [oldId]; after.flows[0].productIds = [newId];
  const preview = workflowPreview(before, after, { products: [{ id: oldId, name: "Produkti i vjetër", isActive: true }, { id: newId, name: "Produkti i ri", isActive: false }], services: [] });
  expect(preview.fields).toContainEqual(expect.objectContaining({ before: expect.stringContaining("Produkti i vjetër"), after: expect.stringContaining("Produkti i ri") }));
  expect(JSON.stringify(preview)).not.toContain(newId);
});

it("shows binding replacements even when distinct targets have identical names", () => {
  const a = "00000000-0000-4000-8000-000000000001", b = "00000000-0000-4000-8000-000000000002";
  const before = upgradeVisualGraph(legacyStarterGraph()); before.flows[0].productIds = [a];
  const after = structuredClone(before); after.flows[0].productIds = [b];
  const preview = workflowPreview(before, after, { products: [{ id: a, name: "Filxhan", isActive: true }, { id: b, name: "Filxhan", isActive: false }], services: [] });
  expect(preview.fields).toHaveLength(1);
  expect(preview.fields[0].label).toBe("Procesi në qendrën e mesazhit");
  expect(preview.fields[0].before).toContain("Filxhan"); expect(preview.fields[0].after).toContain("Filxhan");
  expect(preview.fields[0].before).not.toBe(preview.fields[0].after);
});

it("accepts main catalog inspection only as a read with no target or operations", () => {
  const read = { action: "workflow_catalog", id: null, message: "", changes: [] };
  expect(readProposal(read).action).toBe("workflow_catalog");
  expect(() => readProposal({ ...read, id: "00000000-0000-4000-8000-000000000001" })).toThrow();
  expect(() => readProposal({ ...read, changes: [{ field: "operations", value: "[]" }] })).toThrow();
});

describe("assistant whole-process management", () => {
  it("removes the order process as one operation while retaining information and support", () => {
    const before = legacyStarterGraph(), snapshot = structuredClone(before);
    const after = applyWorkflowOperations(before, JSON.stringify([{ op: "remove_process", id: "product" }]));
    expect(validateVisualGraph(after).errors).toEqual([]);
    expect(after.version === 2 && after.flows.map(f => f.id)).toEqual(["handoff", "knowledge"]);
    expect(after.nodes.some(n => n.id === "order" || n.id === "product")).toBe(false);
    expect(before).toEqual(snapshot);
  });
  it.each(["Rindërtoje plotësisht për mbështetje", "Replace the whole workflow with support", "Ricrea tutto il flusso per assistenza"])("prepares a reviewable full replacement: %s", request => {
    const before = legacyStarterGraph();
    const operations = [
      { op: "reset", name: "Mbështetje", evidence: request },
      { op: "put_node", node: { id: "help", kind: "handoff", label: "Stafi", position: { x: 20, y: 200 }, config: {} } },
      { op: "put_flow", flow: { id: "support", label: "Ndihmë", kind: "support", entryNodeId: "help", nodeIds: ["help"] } },
    ];
    const after = applyWorkflowOperations(before, JSON.stringify(operations), request);
    expect(validateVisualGraph(after).errors).toEqual([]);
    expect(after.nodes.some(n => n.kind === "product")).toBe(false);
    expect(workflowPreview(before, after).fields.some(f => f.label === "Hap i hequr")).toBe(true);
    expect(before).toEqual(legacyStarterGraph());
  });
  it("rejects replacement evidence from another message and a reset after edits", () => {
    expect(() => applyWorkflowOperations(legacyStarterGraph(), JSON.stringify([{ op: "reset", name: "New", evidence: "Replace everything" }]), "Change only the label")).toThrow("referencë");
    expect(() => applyWorkflowOperations(legacyStarterGraph(), JSON.stringify([{ op: "rename", name: "New" }, { op: "reset", name: "New", evidence: "Replace" }]), "Replace")).toThrow("i parë");
  });
});
