"use client";
import { formatTokens } from "@/lib/ai/format-tokens";
import { useDashboardLanguage, useDashboardTranslator } from "./language";
import { ProfilePopover } from "./profile-popover";
import { NotificationsMenu, type TopbarNotification } from "./notifications-menu";
import s from "./app-shell.module.css";
import "./workspace-standard.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isDashboardRoute } from "./navigation";
import { organizeWorkspace, workspaceSection, workspaceLabel } from "@/lib/dashboard/navigation/workspace";
import { WorkspaceNavigation } from "./workspace-navigation";
import { WorkspacePicker } from "./workspace-picker";
import type { NavItem } from "@/lib/dashboard/navigation/builder";
import { BrandLogo } from "@/components/brand/logo";
import { Icon } from "./icon";
import { AssistantWorkspaceSurface, useAssistantWorkspace } from "@/components/business-assistant/workspace";
import { LiveMark, ReadyStrip } from "./ready-strip";
import type { Readiness } from "@/lib/setup/readiness";

export function AppShell({
  children,
  name,
  slug,
  admin = false,
  email,
  userName,
  platformAdmin = false,
  businesses = [],
  navigationItems,
  nativeHost: embedded = false,
  aiUsage,
  channelsAttention,
  readiness,
  notifications,
}: {
  children: React.ReactNode;
  name: string;
  slug?: string;
  admin?: boolean;
  email?: string;
  userName?: string;
  platformAdmin?: boolean;
  businesses?: { id: string; name: string; slug: string; logo_url?: string | null }[];
  navigationItems: NavItem[];
  nativeHost?: boolean;
  /** This month's OpenAI usage, present only for business owners and platform administrators. */
  aiUsage?: { calls: number; tokens: number };
  channelsAttention?: { instagram: boolean; whatsapp: boolean };
  /** Is the agent live, and what is left: the header mark and the home strip. */
  readiness?: Readiness | null;
  /** Follow-up notices for the bell; null when they could not be read. Absent in the admin panel. */
  notifications?: TopbarNotification[] | null;
}) {
  const [nativeHost, setNativeHost] = useState(embedded);
  useEffect(() => { if (/AgjentiNative\/2\.0/.test(navigator.userAgent)) setNativeHost(true); }, []);
  const t = useDashboardTranslator();
  const language = useDashboardLanguage();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [backdrop, setBackdrop] = useState(false);
  const assistant = useAssistantWorkspace();
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [mobile, setMobile] = useState(false);
  // Same default on the server and the first paint as after reading the stored choice, so the menu does not flash wide.
  const [iconsOnly, setIconsOnly] = useState(!admin);
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null);
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const media = matchMedia("(max-width: 760px)");
    const sync = () => {
      setMobile(media.matches);
      if (!media.matches) setOpen(false);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    try {
      const stored = localStorage.getItem("agjenti.sidebar.icons");
      setIconsOnly(stored === "1" || (stored === null && !admin));
    } catch {
      /* Preference stays expanded when storage is unavailable. */
    }
  }, [admin]);
  const iconRail = iconsOnly && !mobile;
  useEffect(() => {
    const nav = sidebar.current?.querySelector("nav");
    if (!nav) return;
    const hide = () => setTip(null);
    nav.addEventListener("scroll", hide, { passive: true });
    return () => nav.removeEventListener("scroll", hide);
  }, [iconRail]);
  function toggleIcons() {
    setTip(null);
    setIconsOnly((current) => {
      const next = !current;
      try {
        localStorage.setItem("agjenti.sidebar.icons", next ? "1" : "0");
      } catch {
        /* The choice still applies for this visit. */
      }
      return next;
    });
  }
  function showTip(event: React.SyntheticEvent) {
    const el = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tip]");
    const text = el?.dataset.tip;
    if (!el || !text || (!iconRail && !el.classList.contains("sidebar-icon-toggle"))) return;
    const rect = el.getBoundingClientRect();
    const top = rect.top + rect.height / 2;
    const left = rect.right + 8;
    setTip((current) => current?.text === text && Math.abs(current.top - top) < 1 && Math.abs(current.left - left) < 1 ? current : { text, top, left });
  }
  function hideTip(event: React.MouseEvent | React.FocusEvent) {
    const next = (event.relatedTarget as HTMLElement | null)?.closest?.("[data-tip]");
    if (next && event.currentTarget.contains(next)) return;
    setTip(null);
  }
  useEffect(() => {
    const viewport = window.visualViewport;
    let restingHeight = viewport?.height ?? window.innerHeight;
    const sync = () => {
      const editing = document.activeElement?.matches(
        "input, textarea, select, [contenteditable='true']",
      );
      if (!editing) restingHeight = viewport?.height ?? window.innerHeight;
      setKeyboardOpen(
        Boolean(
          editing &&
          viewport &&
          Math.max(restingHeight, window.innerHeight) - viewport.height > 120,
        ),
      );
    };
    viewport?.addEventListener("resize", sync);
    document.addEventListener("focusin", sync);
    document.addEventListener("focusout", sync);
    return () => {
      viewport?.removeEventListener("resize", sync);
      document.removeEventListener("focusin", sync);
      document.removeEventListener("focusout", sync);
    };
  }, []);
  useEffect(() => {
    if (searchOpen && mobile) searchInput.current?.focus();
  }, [searchOpen, mobile]);
  useEffect(() => {
    if (!open || !mobile) {
      setBackdrop(false);
      return;
    }
    const frame = requestAnimationFrame(() => setBackdrop(true));
    return () => cancelAnimationFrame(frame);
  }, [open, mobile]);
  useEffect(() => {
    if (!open || !mobile) return;
    const trigger = menuButton.current;
    const root = document.documentElement;
    const scrollY = window.scrollY;
    root.classList.add("drawer-scroll-lock");
    root.style.setProperty("--drawer-scroll-y", `-${scrollY}px`);
    const focusable = () =>
      Array.from(
        sidebar.current?.querySelectorAll<HTMLElement>(
          "a[href],button,summary,input",
        ) ?? [],
      ).filter(
        (el) =>
          !el.classList.contains("mobile-drawer-close") &&
          el.getClientRects().length > 0 &&
          !el.hasAttribute("disabled"),
      );
    const closeButton = sidebar.current?.querySelector<HTMLElement>(
      ".mobile-drawer-close",
    );
    (closeButton ?? focusable()[0])?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setOpen(false);
      }
      if (event.key === "Tab") {
        const list = [
          ...(closeButton ? [closeButton] : []),
          ...focusable(),
        ];
        const first = list[0];
        const last = list.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      root.classList.remove("drawer-scroll-lock");
      root.style.removeProperty("--drawer-scroll-y");
      window.scrollTo(0, scrollY);
      document.removeEventListener("keydown", onKey);
      trigger?.focus();
    };
  }, [open, mobile]);
  const base = admin ? "/admin" : `/b/${slug}`;
  const inboxDetailView = !admin && pathname.startsWith(`${base}/inbox/`);
  const items = navigationItems;
  const workspace = organizeWorkspace(items);
  const section = workspaceSection(pathname, base, workspace);
  const searchItems = admin ? items : workspace.search;
  const searchMatches = searchItems.filter(item =>
    [item.label, ...(admin ? [] : [workspaceLabel(item)])].some(label =>
      t(label).toLocaleLowerCase().includes(search.toLocaleLowerCase()),
    ),
  ).filter((item, index, matches) => matches.findIndex(other => other.path === item.path) === index);
  // In the native app the page has no dashboard frame; its Assistant page ("Hap versionin web") still shows the Assistant.
  if (nativeHost && !admin) return <main className={`native-business-content ${s.nativeContent} ${s.shell}`}>{pathname === `${base}/assistant` && <AssistantWorkspaceSurface/>}{children}</main>;
  return (
    <div
      style={{"--assistant-panel-width": `${assistant?.panelWidth ?? 440}px`} as React.CSSProperties}
      className={`dashboard-shell ${pathname === `${base}/assistant` ? "assistant-page-open" : ""} ${!admin ? s.shell : ""} ${iconRail ? "is-icons" : ""} ${!admin && slug ? "has-assistant-dock assistant-first-mobile assistant-workspace" : ""} ${!admin && pathname === base ? "mobile-assistant-home" : ""} ${assistant?.open && pathname !== base && pathname !== `${base}/assistant` ? "assistant-panel-open" : ""} ${open ? "drawer-open" : ""} ${keyboardOpen ? "keyboard-open" : ""} ${inboxDetailView ? "inbox-detail-view" : ""}`}
    >
      <aside
        ref={sidebar}
        id="dashboard-navigation"
        className={`dashboard-sidebar ${open ? "is-open" : ""}`}
        onMouseOver={showTip}
        onMouseOut={hideTip}
        onFocus={showTip}
        onBlur={hideTip}
        role={mobile && open ? "dialog" : undefined}
        aria-modal={mobile && open ? true : undefined}
        aria-label={mobile && open ? t("Menuja kryesore") : undefined}
        aria-hidden={mobile && !open ? true : undefined}
        inert={mobile && !open ? true : undefined}
      >
        <div className="mobile-drawer-header">
          <Link
            href={platformAdmin || admin ? "/admin" : base}
            className="dashboard-brand"
            data-tip={iconRail ? "agjenti.app" : undefined}
            onClick={() => setOpen(false)}
          >
            <BrandLogo size={36} priority />
          </Link>
          <button
            type="button"
            className="mobile-drawer-close"
            onClick={() => setOpen(false)}
            aria-label={t("Mbyll menunë")}
          >
            ×
          </button>
        </div>
        <WorkspacePicker name={name} slug={slug} admin={admin} platformAdmin={platformAdmin} businesses={businesses} compact={iconRail} onNavigate={() => setOpen(false)} />
        <nav
          aria-label={admin ? "Menuja e administratorit" : t("Menuja e biznesit")}
        >
          {admin ? items.map((item) => {
            const href = `${base}${item.path ? `/${item.path}` : ""}`;
            const active = isDashboardRoute(pathname, base, item.path);
            return (
              <Link
                key={item.id}
                href={href}
                aria-current={active ? "page" : undefined}
                data-tip={iconRail ? item.label : undefined}
                onClick={() => setOpen(false)}
                className={`dashboard-nav ${active ? "active" : ""}`}
              >
                <Icon name={item.icon} />
                <span className="nav-label">{admin ? item.label : t(item.label)}</span>
              </Link>
            );
          }) : <WorkspaceNavigation navigation={workspace} section={section} base={base} pathname={pathname} channelsAttention={channelsAttention} iconsOnly={iconRail} onNavigate={() => { setOpen(false); if (mobile) assistant?.setOpen(false); }} />}
        </nav>
        <footer className="dashboard-sidebar-footer sidebar-account">
          {/* Phones: the notices open from the drawer (Aktiviteti lists the same ones), not from the header. */}
          {!admin && notifications !== undefined && <Link href={`${base}/activity`} className={`dashboard-nav sidebar-notifications ${pathname === `${base}/activity` ? "active" : ""}`}
            onClick={() => { setOpen(false); assistant?.setOpen(false); }}>
            <Icon name="bell" /><span className="nav-label">{t("Njoftimet")}</span>
          </Link>}
          <ProfilePopover key={pathname} base={base} name={userName || email || name} email={email} compact={iconRail}
            links={admin ? [{ href: `${base}/account`, label: "Llogaria", icon: "customers" }] : undefined}
            onNavigate={() => { setOpen(false); assistant?.setOpen(false); }} />
        </footer>
      </aside>
      {tip && (
        <div className="sidebar-tip" style={{ top: tip.top, left: tip.left }} aria-hidden="true">
          {tip.text}
        </div>
      )}
      {backdrop && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label={t("Mbyll menunë")}
          tabIndex={-1}
          onClick={() => setOpen(false)}
        />
      )}
      <div className="dashboard-main">
        <header
          className={`dashboard-topbar ${searchOpen ? "search-is-open" : ""}`}
        >
          {/* Desktop frame: the brand sits in the top strip; the drawer keeps its own on phones. */}
          {!admin && <Link href={platformAdmin ? "/admin" : base} className="topbar-brand" aria-label="Agjenti.app">
            <BrandLogo size={30} />
          </Link>}
          <button
            type="button"
            ref={menuButton}
            aria-controls="dashboard-navigation"
            className="mobile-menu btn btn-ghost"
            aria-label={t("Hap ose mbyll menunë")}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Icon name="menu" size={28} />
          </button>
          {/* Phone header: the business as its logo or initials; the name and the other businesses open in the picker. */}
          {!admin && mobile ? <WorkspacePicker name={name} slug={slug} admin={false} platformAdmin={platformAdmin} businesses={businesses} topbar onNavigate={() => setOpen(false)} /> : <Link className="mobile-workspace-title" href={base}>
            <strong>{name}</strong>
            <small>{admin ? "Administrimi" : "Agjenti.app"}</small>
          </Link>}
          <button
            className="mobile-search-toggle btn btn-ghost"
            type="button"
            aria-label={searchOpen ? t("Mbyll kërkimin") : t("Hap kërkimin")}
            aria-expanded={searchOpen}
            aria-controls="dashboard-page-search"
            onClick={() => {
              setSearchOpen(!searchOpen);
              setSearch("");
            }}
          >
            <Icon name="search" />
          </button>
          <div className="topbar-search-row">
          <button
            type="button"
            className="sidebar-icon-toggle"
            aria-pressed={iconsOnly}
            aria-label={t(iconsOnly ? "Shfaq menunë me tekst" : "Shfaq vetëm ikonat")}
            data-tip={t(iconsOnly ? "Shfaq menunë me tekst" : "Shfaq vetëm ikonat")}
            onClick={toggleIcons}
            onMouseOver={showTip}
            onMouseOut={hideTip}
            onFocus={showTip}
            onBlur={hideTip}
          >
            <Icon name="sidebar" size={18} />
          </button>
          <div className="dashboard-search" id="dashboard-page-search">
            <Icon name="search" size={18} />
            <input
              ref={searchInput}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearchOpen(false);
                  setSearch("");
                }
              }}
              aria-label={t("Kërko faqe")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Kërko në panel…")}
            />
            {search && (
              <div className="search-results">
                {searchMatches.map((item) => (
                    <Link
                      key={`${item.id}-${admin ? item.label : t(item.label)}`}
                      onClick={() => {
                        setSearch("");
                        setSearchOpen(false);
                        setOpen(false);
                      }}
                      href={`${base}${item.path ? `/${item.path}` : ""}`}
                    >
                      {admin ? item.label : t(workspaceLabel(item))}
                      <Icon name="arrow" size={15} />
                    </Link>
                  ))}
                {searchMatches.length === 0 && <p>{t("Nuk u gjet asnjë faqe.")}</p>}
              </div>
            )}
          </div>
          </div>
          {!admin && readiness && slug && <LiveMark slug={slug} readiness={readiness} />}
          {!admin && aiUsage !== undefined && (
            <p
              className="ai-usage-pill topbar-pill"
              title={`${t("Kosto AI e platformës, vetëm për administratorët")}: ${groupDigits(aiUsage.calls, language)} ${t("thirrje te OpenAI për këtë biznes që nga fillimi i muajit")}`}
            >
              <span className="topbar-pill-coin" aria-hidden="true"><Icon name="spark" size={14} /></span>
              <strong title={groupDigits(aiUsage.tokens, language)}>{formatTokens(aiUsage.tokens)}</strong>
              <span>{t("tokena këtë muaj")}</span>
            </p>
          )}
          {!admin && slug && <div id="personal-assistant-slot" className="personal-assistant-slot" />}
          {/* Desktop: notices and the account at the top right; on phones the account stays in the drawer. */}
          <div className="topbar-account">
            {!admin && notifications !== undefined && <NotificationsMenu base={base} items={notifications} onNavigate={() => assistant?.setOpen(false)} />}
            <ProfilePopover base={base} name={userName || email || name} email={email} compact placement="down"
              links={admin ? [{ href: `${base}/account`, label: "Llogaria", icon: "customers" }] : undefined}
              onNavigate={() => assistant?.setOpen(false)} />
          </div>
        </header>
        <main className="dashboard-content">
          {/* Stable placement retains pending cards and the composer across navigation. */}
          {!admin && readiness && slug && pathname === base && <ReadyStrip slug={slug} readiness={readiness} />}
          {!admin && <AssistantWorkspaceSurface/>}
          {children}
        </main>
      </div>

    </div>
  );
}

// Compatibility for the independent administrator layout.
export { AppShell as DashboardShell };

/** Same text on the server and in the browser: Node and browsers ship different
 * locale data for "sq-AL" (3232 vs 3,232), which breaks hydration. */
function groupDigits(value: number, language: string) {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, language === "en" ? "," : "\u00a0");
}
