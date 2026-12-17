"use client";
import Link from "next/link";
import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { Icon } from "./icon";
import { Modal } from "@/components/modal/modal";
import { EmptyState } from "./ui";
import { ListToolbar } from "./list-toolbar";
import type { RowMenuItem } from "./row-menu";

export type BrowserRecord = {
  id: string;
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  badge?: ReactNode;
  /** Left out when the row already says everything: the list then fills the width, without a detail panel. */
  detail?: ReactNode;
  cells?: ReactNode[];
  /** The row's own actions (e.g. a ⋯ menu), in a last column. */
  actions?: ReactNode;
  /** Values matched against `facets` in client-side lists. */
  facets?: Record<string, string>;
};

export type BrowserFacet = { key: string; label: string; options: { value: string; label: string }[] };

/**
 * The record whose detail (and so whose actions) the panel shows. An opened record is looked up in the whole list by
 * its id, so a page, filter, search or sort that hides its row never puts another record in its place. Only a preview
 * (nothing opened) follows the visible rows. An opened id that is not in the list shows nothing, never a stand-in.
 */
export function displayedRecord<R extends { id: string }>(
  { records, rows, selected, opened }: { records: readonly R[]; rows: readonly R[]; selected: string; opened: boolean },
): R | undefined {
  if (opened) return records.find((r) => r.id === selected);
  return rows.find((r) => r.id === selected) ?? rows[0];
}

/** How a list starts from a link to one record (?order=…): open it when it is in the list, otherwise say it was not
 * found (missing, deleted or not this business's) and open nothing else. */
export function initialSelection(records: readonly { id: string }[], initialOpenId: string | undefined) {
  const requested = initialOpenId ?? "";
  const found = Boolean(requested) && records.some((r) => r.id === requested);
  return {
    selected: found ? requested : (records[0]?.id ?? ""),
    opened: found,
    unresolved: Boolean(requested) && !found,
  };
}

export function RecordBrowser({
  records,
  serverPage,
  hideSearch = false,
  columns,
  placeholder = "Kërko…",
  emptyTitle = "Nuk ka të dhëna",
  emptyDescription = "Të dhënat do të shfaqen këtu pasi t’i shtosh.",
  emptyIcon = "inbox",
  listTitle = "Të gjitha",
  createForm,
  createLabel = "Shto të re",
  createAsModal = false,
  detailAsModal = false,
  detailClassName,
  initialOpenId,
  facets = [],
  facetChips,
  sortable = false,
}: {
  /** One facet shown as chips above the list, each with how many records it holds; options without any are left out. */
  facetChips?: string;
  /** Client-side filters; ignored for server-paged lists. */
  facets?: BrowserFacet[];
  /** Offers title ordering alongside the original order in client-side lists. */
  sortable?: boolean;
  serverPage?: {
    page: number;
    pageSize: number;
    total: number;
    search: string;
    path: string;
    filters?: Record<string, string>;
  };
  hideSearch?: boolean;
  records: BrowserRecord[];
  columns?: string[];
  placeholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  /** The empty list's icon, the section's own. */
  emptyIcon?: string;
  listTitle?: string;
  createForm?: ReactNode;
  createLabel?: string;
  /** Kur true, forma e krijimit hapet në modal, jo në panelin e detajeve. */
  createAsModal?: boolean;
  /** Kur true, detajet hapen në një modal mbi listën (në desktop); në telefon mbeten në ekran të plotë. */
  detailAsModal?: boolean;
  detailClassName?: string;
  /** Një regjistrim që hapet menjëherë (p.sh. nga një lidhje ?order=…); kur nuk është në listë, paneli thotë që nuk u
   * gjet dhe nuk hap asnjë regjistrim tjetër. */
  initialOpenId?: string;
}) {
  const [query, setQuery] = useState("");
  const [start] = useState(() => initialSelection(records, initialOpenId));
  const [selected, setSelected] = useState(start.selected);
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(0);
  const [opened, setOpened] = useState(start.opened);
  const [unresolved, setUnresolved] = useState(start.unresolved);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [byTitle, setByTitle] = useState(false);
  // The open record is gone (deleted, or no longer in the list after a refresh): back to the list, never another
  // record shown in its place, where a second action would hit the wrong one.
  if (opened && selected && !records.some((r) => r.id === selected)) {
    setOpened(false);
    setSelected(records[0]?.id ?? "");
  }
  const filtered = serverPage
    ? records
    : records.filter(
        (r) =>
          `${r.title} ${r.subtitle ?? ""}`
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase()) &&
          Object.entries(chosen).every(([key, value]) => r.facets?.[key] === value),
      );
  const matches = byTitle && !serverPage
    ? [...filtered].sort((a, b) => a.title.localeCompare(b.title))
    : filtered;
  const activeFilters = Object.keys(chosen).filter((key) => key !== facetChips).length;
  const chipFacet = serverPage ? undefined : facets.find((f) => f.key === facetChips);
  const choose = (key: string, value: string) => {
    setChosen((current) => {
      const next = { ...current };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
    setPage(0);
  };
  const filterItems: RowMenuItem[] = serverPage
    ? []
    : [
        // A facet shown as chips is chosen there, not again in the menu.
        ...facets.filter((facet) => facet.key !== facetChips).flatMap((facet) =>
          [{ value: "", label: "Të gjitha" }, ...facet.options].map((option) => ({
            group: facet.label,
            label: option.label,
            checked: (chosen[facet.key] ?? "") === option.value,
            onSelect: () => {
              setChosen((current) => {
                const next = { ...current };
                if (option.value) next[facet.key] = option.value;
                else delete next[facet.key];
                return next;
              });
              setPage(0);
            },
          })),
        ),
        ...(Object.keys(chosen).some((key) => key !== facetChips)
          ? [{ label: "Pastro filtrat", onSelect: () => { setChosen((current) => (facetChips && current[facetChips] ? { [facetChips]: current[facetChips] } : {})); setPage(0); } }]
          : []),
      ];
  const optionItems: RowMenuItem[] =
    sortable && !serverPage
      ? [
          { group: "Rendit sipas", label: "Më të rejat", checked: !byTitle, onSelect: () => setByTitle(false) },
          { group: "Rendit sipas", label: "Emri (A–Z)", checked: byTitle, onSelect: () => setByTitle(true) },
        ]
      : [];
  function open(id: string) {
    setSelected(id);
    setOpened(true);
    setUnresolved(false);
    if (!createAsModal) setCreating(false);
  }
  const safePage = Math.min(
    page,
    Math.max(0, Math.ceil(matches.length / 10) - 1),
  );
  const rows = serverPage
    ? matches
    : matches.slice(safePage * 10, safePage * 10 + 10);
  function pageHref(page: number) {
    return `${serverPage!.path}?${new URLSearchParams({ ...serverPage!.filters, page: String(page), q: serverPage!.search })}`;
  }
  const active = unresolved ? undefined : displayedRecord({ records, rows, selected, opened });

  // Without any detail the list is the whole page: rows open nothing, and there is no panel beside them.
  const withDetail = Boolean(createForm) || records.some((r) => r.detail != null);
  const withActions = records.some((r) => r.actions != null);
  const detailOpen = withDetail && (opened || unresolved || (creating && !createAsModal));
  useEffect(() => {
    if (!detailOpen) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || (createAsModal && creating) || (!detailAsModal && !window.matchMedia("(max-width: 1200px)").matches)) return;
      setOpened(false);
      setUnresolved(false);
      setCreating(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [detailOpen, detailAsModal, createAsModal, creating]);

  const formWithClose =
    createAsModal && isValidElement(createForm)
      ? cloneElement(createForm as ReactElement<{ onSuccess?: () => void }>, {
          onSuccess: () => setCreating(false),
        })
      : createForm;

  return (
    <div className={`record-browser ${columns ? "table-browser" : ""}${detailAsModal ? " detail-modal" : ""}${detailOpen ? " is-detail-open" : ""}${withDetail ? "" : " no-detail"}`}>
      <section className="panel record-list">
        <div className="record-toolbar">
          <h2>
            {listTitle} <span>{serverPage?.total ?? records.length}</span>
          </h2>
          {createForm && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setCreating(!creating)}
            >
              {creating && !createAsModal ? "Mbyll" : `+ ${createLabel}`}
            </button>
          )}
        </div>
        {chipFacet && (
          <div className="record-chips" role="group" aria-label={chipFacet.label}>
            {[{ value: "", label: "Të gjitha" }, ...chipFacet.options].map((option) => {
              const count = option.value ? records.filter((r) => r.facets?.[chipFacet.key] === option.value).length : records.length;
              if (option.value && !count) return null;
              const on = (chosen[chipFacet.key] ?? "") === option.value;
              return (
                <button key={option.value || "all"} type="button" className={`record-chip${on ? " is-active" : ""}`} aria-pressed={on}
                  onClick={() => choose(chipFacet.key, option.value)}>
                  {option.label}{option.value ? <span>{count}</span> : null}
                </button>
              );
            })}
          </div>
        )}
        {hideSearch && !filterItems.length && !optionItems.length ? null : (
        <ListToolbar subject="listën" filters={filterItems} activeFilters={activeFilters} options={optionItems}>
        {hideSearch ? null : serverPage ? (
          <form
            action={serverPage.path}
            className="record-search"
            key={serverPage.search}
          >
            <Icon name="search" size={18} />
            <input
              name="q"
              aria-label={placeholder}
              placeholder={placeholder}
              defaultValue={serverPage.search}
              maxLength={100}
            />
            <button className="btn btn-ghost" type="submit">
              Kërko
            </button>
          </form>
        ) : (
          <div className="record-search">
            <Icon name="search" size={18} />
            <input
              aria-label={placeholder}
              placeholder={placeholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
            />
          </div>
        )}
        </ListToolbar>
        )}
        {rows.length ? (
          columns ? (
            <>
            <ul className="record-cards">
              {rows.map((r) => (
                <li key={r.id} className="record-card-shell">
                  {r.leading}
                  {withDetail ? (
                    <button type="button" className="record-card" onClick={() => open(r.id)}>
                      <CardCopy record={r} />
                      <span className="record-card-chevron" aria-hidden>›</span>
                    </button>
                  ) : (
                    <div className="record-card"><CardCopy record={r} /></div>
                  )}
                  {r.actions}
                </li>
              ))}
            </ul>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{columns[0]}</th>
                    {columns.slice(1).map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                    {withActions && <th aria-label="Veprime" />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className={
                        withDetail && active?.id === r.id && !(creating && !createAsModal)
                          ? "selected"
                          : ""
                      }
                    >
                      <td>
                        <div className={r.leading ? "row-select-with-leading" : undefined}>
                          {r.leading}
                        {withDetail ? (
                          <button
                            type="button"
                            className="row-select"
                            onClick={() => open(r.id)}
                          >
                            <span className="row-select-copy">
                              <strong>{r.title}</strong>
                              <small>{r.subtitle}</small>
                            </span>
                          </button>
                        ) : (
                          <span className="row-select row-select-static">
                            <span className="row-select-copy">
                              <strong>{r.title}</strong>
                              <small>{r.subtitle}</small>
                            </span>
                          </span>
                        )}
                        </div>
                      </td>
                      {r.cells?.map((cell, i) => (
                        <td key={i}>{cell}</td>
                      ))}
                      {withActions && <td className="record-row-actions">{r.actions}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          ) : (
            <div className="record-items">
              {rows.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  className={`record-item ${active?.id === r.id && !(creating && !createAsModal) ? "selected" : ""}`}
                  onClick={() => open(r.id)}
                  aria-pressed={
                    active?.id === r.id && !(creating && !createAsModal)
                  }
                >
                  <span className="record-monogram">
                    {r.title.slice(0, 2).toUpperCase()}
                  </span>
                  <span className="record-item-copy">
                    <strong>{r.title}</strong>
                    <small>{r.subtitle}</small>
                  </span>
                  {r.badge}
                </button>
              ))}
            </div>
          )
        ) : (
          <EmptyState
            icon={serverPage?.search || query || activeFilters ? "search" : emptyIcon}
            title={
              serverPage?.search || query || activeFilters
                ? "Nuk u gjet asnjë rezultat"
                : emptyTitle
            }
            description={
              serverPage?.search || query || activeFilters
                ? "Provo një emër, term ose filtër tjetër."
                : emptyDescription
            }
            action={serverPage?.search ? <Link className="btn btn-ghost" href={serverPage.path}>Pastro kërkimin</Link>
              : query || activeFilters ? <button type="button" className="btn btn-ghost" onClick={() => { setQuery(""); setChosen((current) => (facetChips && current[facetChips] ? { [facetChips]: current[facetChips] } : {})); setPage(0); }}>Pastro kërkimin</button>
              : undefined}
          />
        )}
        {serverPage ? (
          <div className="pagination">
            <span>
              {rows.length
                ? (serverPage.page - 1) * serverPage.pageSize + 1
                : 0}
              –
              {rows.length
                ? (serverPage.page - 1) * serverPage.pageSize + rows.length
                : 0}{" "}
              nga {serverPage.total}
            </span>
            {serverPage.page > 1 && (
              <Link
                prefetch={false}
                href={pageHref(serverPage.page - 1)}
                aria-label="Faqja e mëparshme"
              >
                ‹
              </Link>
            )}
            <span className="page-number">{serverPage.page}</span>
            {serverPage.page * serverPage.pageSize < serverPage.total && (
              <Link
                prefetch={false}
                href={pageHref(serverPage.page + 1)}
                aria-label="Faqja tjetër"
              >
                ›
              </Link>
            )}
          </div>
        ) : (
          <div className="pagination">
            <span>
              {matches.length ? safePage * 10 + 1 : 0}–
              {Math.min((safePage + 1) * 10, matches.length)} nga{" "}
              {matches.length}
            </span>
            <button
              type="button"
              aria-label="Faqja e mëparshme"
              disabled={safePage === 0}
              onClick={() => setPage(safePage - 1)}
            >
              ‹
            </button>
            <span className="page-number">{safePage + 1}</span>
            <button
              type="button"
              aria-label="Faqja tjetër"
              disabled={(safePage + 1) * 10 >= matches.length}
              onClick={() => setPage(safePage + 1)}
            >
              ›
            </button>
          </div>
        )}
      </section>
      {withDetail && detailAsModal && detailOpen ? (
        <div className="record-detail-backdrop" aria-hidden onClick={() => { setOpened(false); setUnresolved(false); setCreating(false); }} />
      ) : null}
      {withDetail && <section
        className={["panel record-detail", detailClassName].filter(Boolean).join(" ")}
        {...(detailAsModal && detailOpen ? { role: "dialog", "aria-modal": true } : {})}
        key={
          creating && !createAsModal ? "create" : unresolved ? "unresolved" : (active?.id ?? "empty")
        }
      >
        <button
          type="button"
          className="record-detail-back"
          onClick={() => {
            setOpened(false);
            setUnresolved(false);
            setCreating(false);
          }}
        >
          {detailAsModal ? <><span className="record-detail-back-phone">‹ Kthehu te lista</span><span className="record-detail-back-desktop" aria-label="Mbyll">✕</span></> : "‹ Kthehu te lista"}
        </button>
        {creating && !createAsModal ? (
          <>
            <h2 className="detail-title">{createLabel}</h2>
            {createForm}
          </>
        ) : unresolved ? (
          <EmptyState
            title="Regjistrimi nuk u gjet"
            description="Mund të jetë fshirë ose të mos jetë i këtij biznesi. Zgjidh një rresht nga lista."
          />
        ) : active ? (
          // A detail from a server component arrives as a list of unkeyed children; give each a key.
          Children.toArray(active.detail)
        ) : createForm && !createAsModal ? (
          <>
            <h2 className="detail-title">{createLabel}</h2>
            {createForm}
          </>
        ) : (
          <EmptyState
            title="Detajet"
            description="Zgjidh një rresht për të parë më shumë."
          />
        )}
      </section>}
      {createAsModal && createForm ? (
        <Modal size="md" open={creating} onClose={() => setCreating(false)} title={createLabel}>
          {formWithClose}
        </Modal>
      ) : null}
    </div>
  );
}

function CardCopy({ record }: { record: BrowserRecord }) {
  return (
    <span className="record-card-copy">
      <strong>{record.title}</strong>
      {record.subtitle && <small>{record.subtitle}</small>}
      {record.cells?.length ? (
        <span className="record-card-meta">
          {record.cells.map((cell, i) => <span key={i}>{cell}</span>)}
        </span>
      ) : null}
    </span>
  );
}
