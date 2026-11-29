export function agentBehaviorTabs(ids: readonly string[]) {
  return [
    { id: "communication" as const, path: "agents", label: "Komunikimi dhe stafi", icon: "agents" },
    ...(ids.includes("orders") ? [{ id: "orders" as const, path: "agents/orders", label: "Porositë", icon: "orders" }] : []),
    ...(ids.includes("bookings") || ids.includes("services")
      ? [{ id: "bookings" as const, path: "agents/bookings", label: "Rezervimet", icon: "calendar" }] : []),
    ...(ids.includes("workflows") ? [{ id: "workflows" as const, path: "workflows", label: "Proceset e avancuara", icon: "workflows" }] : []),
  ];
}
