import Link from "next/link";
import s from "./lab.module.css";

const tabs = [
  { id: "overview", href: "/admin/intelligence-lab", label: "Përmbledhja" },
  { id: "runs", href: "/admin/intelligence-lab/runs", label: "Ekzekutimet" },
  { id: "business", href: "/admin/intelligence-lab/business", label: "Testimi i bizneseve" },
  { id: "scenarios", href: "/admin/intelligence-lab/scenarios", label: "Skenarët" },
  { id: "compare", href: "/admin/intelligence-lab/compare", label: "Krahasimi" },
  { id: "regressions", href: "/admin/intelligence-lab/regressions", label: "Regresionet" },
  { id: "cost", href: "/admin/intelligence-lab/cost", label: "Kostoja" },
  { id: "evolution", href: "/admin/intelligence-lab/evolution", label: "Evolucioni" },
] as const;

export function LabTabs({ current }: { current: (typeof tabs)[number]["id"] }) {
  return <nav className={s.tabs} aria-label="Intelligence Lab">
    {tabs.map(t => <Link key={t.id} href={t.href} aria-current={t.id === current ? "page" : undefined}>{t.label}</Link>)}
  </nav>;
}
