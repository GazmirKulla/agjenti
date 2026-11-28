export function agentBehaviorTabs(ids: readonly string[]) {
  return [
    { id: "communication" as const, path: "agents", label: "Komunikimi dhe stafi" },
    ...(ids.includes("orders") ? [{ id: "orders" as const, path: "agents/orders", label: "Porositë" }] : []),
    ...(ids.includes("bookings") || ids.includes("services")
      ? [{ id: "bookings" as const, path: "agents/bookings", label: "Rezervimet" }] : []),
    ...(ids.includes("workflows") ? [{ id: "workflows" as const, path: "workflows", label: "Proceset e avancuara" }] : []),
  ];
}
