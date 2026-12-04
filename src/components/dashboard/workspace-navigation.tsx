"use client";
import { useEffect, useState } from "react";
import { useDashboardTranslator } from "./language";

import Link from "next/link";
import { Icon } from "./icon";
import { activeWorkspaceLink, workspaceLabel, type WorkspaceLink, type organizeWorkspace, type WorkspaceSection } from "@/lib/dashboard/navigation/workspace";
import s from "./workspace-navigation.module.css";
import { BackLink } from "@/components/dashboard/ui";

type Props = { navigation: ReturnType<typeof organizeWorkspace>; section?: WorkspaceSection; base: string; pathname: string; onNavigate: () => void; iconsOnly?: boolean;
  /** Connected channels that need attention (expired, expiring or failing). */
  channelsAttention?: { instagram: boolean; whatsapp: boolean } };

/** Kanalet with its channels always in sight, each with its own mark (the business website is under Produktet). */
function ChannelsGroup({ base, pathname, section, iconsOnly, onNavigate, attention }: {
  base: string; pathname: string; section?: WorkspaceSection; iconsOnly: boolean; onNavigate: () => void;
  attention?: { instagram: boolean; whatsapp: boolean };
}) {
  const t = useDashboardTranslator();
  const overview = `${base}/integrations`;
  const channels = [
    { id: "instagram", label: "Instagram", icon: "instagram", href: `${base}/instagram`, attention: !!attention?.instagram },
    { id: "whatsapp", label: "WhatsApp", icon: "whatsapp", href: `${base}/whatsapp`, attention: !!attention?.whatsapp },
  ];
  const onOverview = pathname === overview;
  return <section className={s.group} aria-label={t("Kanalet")}>
    <div className={s.groupHeading}>
      <Link href={overview} className={`dashboard-nav ${section === "integrations" && onOverview ? "active" : ""}`}
        aria-current={onOverview ? "page" : undefined} data-tip={iconsOnly ? t("Kanalet") : undefined} onClick={onNavigate}>
        <Icon name="integrations"/><span className="nav-label">{t("Kanalet")}</span>
      </Link>
    </div>
    <div className={s.businessLinks}>
      {channels.map(channel => {
        const current = pathname === channel.href || pathname.startsWith(`${channel.href}/`);
        return <Link key={channel.id} href={channel.href} aria-current={current ? "page" : undefined}
          data-tip={iconsOnly ? t(channel.label) : undefined} onClick={onNavigate}>
          <Icon name={channel.icon} size={17}/><span className="nav-label">{t(channel.label)}</span>
          {channel.attention && <span className="nav-attention" role="img" aria-label={t("Ky kanal ka nevojë për vëmendje")} />}
        </Link>;
      })}
    </div>
  </section>;
}

function NavigationGroup({ id, label, icon, href, links, base, pathname, iconsOnly, onNavigate }: {
  id: string; label: string; icon: string; href: string; links: WorkspaceLink[];
  base: string; pathname: string; iconsOnly: boolean; onNavigate: () => void;
}) {
  const t = useDashboardTranslator();
  const active = activeWorkspaceLink(pathname, base, links);
  const [collapsedAt, setCollapsedAt] = useState<string | null>(null);
  useEffect(() => {
    if ((active !== undefined || pathname === href) && collapsedAt !== pathname) setCollapsedAt(null);
  }, [active, pathname, href, collapsedAt]);
  // A new destination reopens its group; a user can still collapse it explicitly.
  const expanded = iconsOnly || collapsedAt === null || (active !== undefined && collapsedAt !== pathname);
  return <section className={s.group} aria-label={t(label)}>
    <div className={s.groupHeading}>
      <Link href={href} className={`dashboard-nav ${pathname === href && active === undefined ? "active" : ""}`}
        aria-current={pathname === href && active === undefined ? "page" : undefined} data-tip={iconsOnly ? t(label) : undefined} onClick={onNavigate}>
        <Icon name={icon}/><span className="nav-label">{t(label)}</span>
      </Link>
      {!iconsOnly && <button type="button" className={s.groupToggle} aria-label={`${t(expanded ? "Mbyll grupin" : "Hap grupin")} ${t(label)}`}
        aria-expanded={expanded} aria-controls={`workspace-${id}`} onClick={() => setCollapsedAt(expanded ? pathname : null)}>
        <span className={expanded ? s.expanded : undefined} aria-hidden="true">⌄</span>
      </button>}
    </div>
    <div id={`workspace-${id}`} className={s.businessLinks} hidden={!expanded}>
      {links.map(item => <Link key={item.path} href={`${base}/${item.path}`} aria-current={active === item.path ? "page" : undefined}
        data-tip={iconsOnly ? t(workspaceLabel(item)) : undefined} onClick={onNavigate}>
        <Icon name={item.icon} size={17}/><span className="nav-label">{t(workspaceLabel(item))}</span>
      </Link>)}
    </div>
  </section>;
}

export function WorkspaceNavigation({ navigation, section, base, pathname, onNavigate, iconsOnly = false, channelsAttention }: Props) {
  const t = useDashboardTranslator();
  const renderLink = (item: Props["navigation"]["primary"][number]) => {
    const label = t(item.label);
    const href = `${base}${item.path ? `/${item.path}` : ""}`;
    const active = section === item.section;
    const current = item.section === "settings" ? pathname === href : active;
    return <Link key={item.id} href={href} className={`dashboard-nav ${active ? "active" : ""}`}
      aria-current={current ? "page" : undefined} data-tip={iconsOnly ? label : undefined} onClick={onNavigate}>
      <Icon name={item.icon}/><span className="nav-label">{label}</span>
    </Link>;
  };
  return <>
    {navigation.main.filter(item => item.id === "home").map(renderLink)}
    <Link href={`${base}/assistant`} className={`dashboard-nav ${pathname === `${base}/assistant` ? "active" : ""}`}
      aria-current={pathname === `${base}/assistant` ? "page" : undefined} data-tip={iconsOnly ? t("Asistenti") : undefined} onClick={onNavigate}>
      <Icon name="spark"/><span className="nav-label">{t("Asistenti")}</span>
    </Link>
    {navigation.main.filter(item => item.id !== "home").map(renderLink)}
    <hr className={s.divider}/>
    <NavigationGroup id="management" label="Menaxhimi" icon="briefcase" href={`${base}/business`} links={navigation.management}
      base={base} pathname={pathname} iconsOnly={iconsOnly} onNavigate={onNavigate}/>
    {navigation.agent.length > 0 && <NavigationGroup id="agent" label="Agjenti" icon="agents" href={`${base}/${navigation.agent[0].path}`}
      links={navigation.agent} base={base} pathname={pathname} iconsOnly={iconsOnly} onNavigate={onNavigate}/>}
    {navigation.integrations.length > 0 && <ChannelsGroup base={base} pathname={pathname} section={section} iconsOnly={iconsOnly}
      onNavigate={onNavigate} attention={channelsAttention} />}
    {navigation.bottom.map(renderLink)}
  </>;
}

export function WorkspaceSectionNavigation({ navigation, section, base, pathname }: Omit<Props, "onNavigate">) {
  const t = useDashboardTranslator();
  if (section === "integrations") return pathname === `${base}/integrations` ? null : <div className={s.context}><BackLink inline href={`${base}/integrations`}>{t("Kanalet")}</BackLink></div>;
  const links = section === "agent" ? navigation.agent : section === "settings" ? navigation.settings : section === "business" ? navigation.business : [];
  if (!links.length) return null;
  const title = section === "agent" ? "Agjenti i klientëve" : section === "settings" ? "Cilësimet" : "Biznesi";
  const active = activeWorkspaceLink(pathname, base, links);
  const advanced = links.filter(item => item.id === "workflows");
  return <section className={s.context}>
    <p>{t(title)}{section === "agent" ? " — Instagram / WhatsApp" : ""}</p>
    <nav aria-label={`Seksionet — ${t(title)}`} className={s.sections}>
      {links.filter(item => item.id !== "workflows").map(item => <Link key={item.id} href={`${base}/${item.path}`} aria-current={active === item.path ? "page" : undefined}><Icon name={item.icon} size={16} />{t(item.label)}</Link>)}
      {!!advanced.length && <details key={pathname} className={s.advanced} open={active === "workflows"}>
        <summary>{t("Avancuar")}</summary>
        {advanced.map(item => <Link key={item.id} href={`${base}/${item.path}`} aria-current={active === item.path ? "page" : undefined}><Icon name={item.icon} size={16} />Editori i proceseve</Link>)}
      </details>}
    </nav>
  </section>;
}
