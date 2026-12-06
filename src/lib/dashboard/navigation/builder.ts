import { moduleRegistry } from "../modules/registry";
import type { DashboardProfile, ModuleId } from "../modules/types";

export type NavItem = {
  id: ModuleId | "chat-lab" | "intelligence-lab" | "pricing" | "actions" | "users" | "usage" | "tasks" | "prompts" | "flows" | "campaigns";
  path: string;
  label: string;
  icon: string;
  /** The business's own name for this section (e.g. "Listimet"); wins over presentation labels. */
  custom?: true;
};

export function buildNavigationItems(
  profile: DashboardProfile,
  variant: "desktop" | "mobile" = "desktop",
  labels: Partial<Record<ModuleId, string>> = {},
): NavItem[] {
  // Leads are a filter of Bisedat ("Të interesuar"), not a menu entry, even in profiles saved with it.
  const ids = (variant === "mobile" ? profile.mobileNavigationItems : profile.navigationItems).filter(id => id !== "leads");
  const items: NavItem[] = ids.map((id) => {
    const mod = moduleRegistry[id];
    return {
      id,
      path: mod.path,
      label: labels[id] ?? (variant === "mobile" && id === "dashboard" ? "Kreu" : mod.label),
      icon: mod.icon,
      ...(labels[id] ? { custom: true as const } : {}),
    };
  });
  if (variant === "desktop") items.push({ id: "campaigns", path: "campaigns", label: "Fushatat", icon: "spark" });
  return items;
}

/** The Platform Admin menu: the sidebar on desktop and the drawer on mobile. */
export function buildAdminNavigation(): NavItem[] {
  return [
    { id: "dashboard", path: "", label: "Dashboard", icon: "dashboard" },
    { id: "customers", path: "businesses", label: "Bizneset", icon: "businesses" },
    { id: "users", path: "users", label: "Përdoruesit", icon: "customers" },
    { id: "usage", path: "usage", label: "Statistikat", icon: "billing" },
    { id: "tasks", path: "tasks", label: "Detyrat", icon: "check" },
    { id: "reports", path: "health", label: "Shëndeti i Agjentit", icon: "reports" },
    { id: "inbox", path: "conversations", label: "Integrime", icon: "inbox" },
    { id: "pricing", path: "pricing", label: "Çmimet", icon: "billing" },
    { id: "actions", path: "actions", label: "Modulet dhe aftësitë", icon: "spark" },
    { id: "chat-lab", path: "chat-lab", label: "Chat Lab", icon: "lab" },
    { id: "intelligence-lab", path: "intelligence-lab", label: "Intelligence Lab", icon: "reports" },
    { id: "prompts", path: "prompts", label: "Promptet", icon: "knowledge" },
    { id: "flows", path: "flows", label: "Rrjedhat", icon: "workflows" },
    { id: "agents", path: "onboarding", label: "Onboarding", icon: "spark" },
    { id: "settings", path: "settings", label: "Cilësimet", icon: "settings" },
  ];
}
