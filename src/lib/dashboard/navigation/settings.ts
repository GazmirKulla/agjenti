/** Routed destinations only; permissions remain enforced by server loaders/actions. */
export const settingsGroups = [
  { label: "Personale", items: [{ path: "profile", label: "Profili" }, { path: "preferences", label: "Preferencat" }] },
  { label: "Biznesi", items: [{ path: "business", label: "Emri dhe logoja" }, { path: "fulfillment", label: "Dorëzimi dhe pagesa" }, { path: "billing", label: "Paketa dhe pagesat" }] },
  { label: "Avancuar", items: [{ path: "modules", label: "Modulet" }, { path: "advanced", label: "Mjete të avancuara" }] },
] as const;
