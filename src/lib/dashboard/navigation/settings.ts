/** Routed destinations only; permissions remain enforced by server loaders/actions. */
export const settingsGroups = [
  { label: "Personale", items: [{ path: "profile", label: "Profili", icon: "customers" }, { path: "preferences", label: "Preferencat", icon: "settings" }] },
  { label: "Biznesi", items: [{ path: "business", label: "Emri dhe logoja", icon: "store" }, { path: "fulfillment", label: "Dorëzimi dhe pagesa", icon: "car" }, { path: "billing", label: "Paketa dhe pagesat", icon: "billing" }] },
  { label: "Avancuar", items: [{ path: "modules", label: "Modulet", icon: "dashboard" }, { path: "advanced", label: "Mjete të avancuara", icon: "wrench" }] },
] as const;
