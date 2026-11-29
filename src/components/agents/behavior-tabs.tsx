"use client";

import { useId, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { useDashboardTranslator } from "@/components/dashboard/language";

type Tab = { id: string; label: string; icon: string; panel: ReactNode };

export function BehaviorTabs({ tabs }: { tabs: Tab[] }) {
  const baseId = useId();
  const t = useDashboardTranslator();
  const searchParams = useSearchParams();
  const activeIndex = tabs.findIndex(tab => tab.id === searchParams.get("tab"));
  const current = tabs[Math.max(activeIndex, 0)];

  function select(id: string) {
    if (id === current.id) return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    url.hash = "";
    // Next observes this history update without requesting a new server page.
    window.history.pushState(null, "", url);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = Math.max(activeIndex, 0);
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const id = tabs[next].id;
    select(id);
    document.getElementById(`${baseId}-tab-${id}`)?.focus();
  }

  return <>
    <div className="settings-tabs" role="tablist" aria-label={t("Cilësimet e sjelljes")} onKeyDown={onKeyDown}>
      {tabs.map(tab => <button
        key={tab.id}
        id={`${baseId}-tab-${tab.id}`}
        type="button"
        role="tab"
        aria-selected={tab.id === current.id}
        aria-controls={`${baseId}-panel-${tab.id}`}
        tabIndex={tab.id === current.id ? 0 : -1}
        onClick={() => select(tab.id)}
      ><Icon name={tab.icon} size={16} />{t(tab.label)}</button>)}
    </div>
    {tabs.map(tab => <div
      key={tab.id}
      id={`${baseId}-panel-${tab.id}`}
      role="tabpanel"
      aria-labelledby={`${baseId}-tab-${tab.id}`}
      hidden={tab.id !== current.id}
    >{tab.id === current.id ? tab.panel : null}</div>)}
  </>;
}
