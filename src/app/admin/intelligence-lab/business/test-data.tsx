"use client";
import { useState } from "react";
import { bookingStatusLabels } from "@/components/calendar/booking-calendar-modes";
import { customerCapabilities } from "@/lib/tracking/capabilities";
import { deliveryFieldLabels } from "@/lib/orders/fulfillment-view";
import { orderStatusLabel } from "@/lib/orders/status";
import type { Created } from "@/lib/agent-testing/store";
import { Conversations, type Entry } from "./conversations";
import { actionText, questionText } from "./labels";
import lab from "../lab.module.css";
import s from "./progress.module.css";

type View = "conversations" | "orders" | "bookings" | "staff" | "actions";
type Kept = { entry: Entry; created: Created };
type Open = (id: string) => void;
const money = (value: number | null, currency: string) => value === null ? "—" : `${value.toLocaleString("sq-AL", { maximumFractionDigits: 2 })} ${currency}`;
// 13.12.2026, 10:07: browsers without Albanian month names would write them in English.
const time = (value: string, timezone: string, withDay = true) => new Intl.DateTimeFormat("de-DE", { ...(withDay ? { day: "2-digit", month: "2-digit", year: "numeric" } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone } as const).format(new Date(value));

/** A test as the business's test mode: its conversations and everything the agent left in the test's own database. Only for reading. */
export function TestData({ entries, open }: { entries: Entry[]; open: boolean }) {
  const [view, setView] = useState<View>("conversations"), [picked, setPicked] = useState<string | null>(null);
  const kept = entries.flatMap((entry): Kept[] => entry.result?.detail.created ? [{ entry, created: entry.result.detail.created }] : []);
  const orders = kept.flatMap(({ entry, created }) => created.orders.map(order => ({ entry, order, timezone: created.timezone }))).sort((a, b) => (a.order.number ?? 0) - (b.order.number ?? 0));
  const bookings = kept.flatMap(({ entry, created }) => created.bookings.map(booking => ({ entry, booking, timezone: created.timezone })));
  const handed = (created: Created) => created.actions.filter(action => action.outcome === "handoff" && action.capability !== "customer.knowledge_gap");
  const staff = kept.filter(({ created }) => created.questions.length > 0 || handed(created).length > 0);
  const read: Open = id => { setPicked(id); setView("conversations"); };
  const tabs: [View, string, number][] = [["conversations", "Bisedat", entries.length], ["orders", "Porositë", orders.length], ["bookings", "Rezervimet", bookings.length],
    ["staff", "Për stafin", staff.reduce((sum, { created }) => sum + created.questions.length + handed(created).length, 0)], ["actions", "Veprimet", kept.reduce((sum, { created }) => sum + created.actions.length, 0)]];
  const missing = entries.some(entry => entry.result) && !kept.length;
  const empty = (text: string) => <p className={lab.muted}>{missing ? "Ky test u krye para se të ruheshin të dhënat e krijuara. Nise sërish për t'i parë." : open ? `${text} Testi po vazhdon.` : text}</p>;
  return <>
    <div className="record-chips" role="group" aria-label="Të dhënat e testit">{tabs.map(([id, label, count]) => <button key={id} type="button" className={`record-chip${view === id ? " is-active" : ""}`} aria-pressed={view === id} onClick={() => setView(id)}>{label} <span>{count}</span></button>)}</div>
    {view !== "conversations" && <p className={lab.muted} style={{ margin: 0 }}>Të dhëna prove, vetëm për t&apos;u parë. Nuk janë te porositë dhe rezervimet e vërteta të biznesit.</p>}
    {view === "conversations" && <Conversations entries={entries} picked={picked} pick={setPicked} />}
    {view === "orders" && (orders.length ? <ul className={s.records}>{orders.map(({ entry, order, timezone }, i) => <li key={`${entry.id}-${i}`} className={s.record}>
      <header className={s.head}><h3>{order.number === null ? "Porosi" : `Porosia #${order.number}`}</h3><span className={`${lab.status} ${lab.none}`}>{orderStatusLabel(order.status)}</span></header>
      <ul className={s.items}>{order.items.map((item, k) => <li key={k}><span><strong>{item.quantity} × {item.name ?? "Produkt"}</strong>{item.choices.map((choice, n) => <small key={n}>{choice.label}: {choice.value}</small>)}</span><span>{money(item.amount, order.currency)}</span></li>)}
        {order.fee !== null && <li><span>Dërgesa</span><span>{money(order.fee, order.currency)}</span></li>}
        <li><strong>Totali</strong><strong>{money(order.total, order.currency)}</strong></li></ul>
      <Details rows={[["Klienti", order.customer.name], ["Telefoni", order.customer.phone], ...Object.entries(order.delivery).map(([key, value]): [string, string] => [(deliveryFieldLabels as Record<string, string>)[key] ?? key, value]), ["Mënyra e dërgesës", order.method], ["Pagesa", order.payment], ["Shënim", order.note], ["U krijua", time(order.at, timezone)]]} />
      <Back entry={entry} read={read} /></li>)}</ul> : empty("Agjenti nuk krijoi asnjë porosi."))}
    {view === "bookings" && (bookings.length ? <ul className={s.records}>{bookings.map(({ entry, booking, timezone }, i) => <li key={`${entry.id}-${i}`} className={s.record}>
      <header className={s.head}><h3>{booking.service}</h3><span className={`${lab.status} ${lab.none}`}>{bookingStatusLabels[booking.status as keyof typeof bookingStatusLabels] ?? booking.status}</span></header>
      <Details rows={[["Koha", `${time(booking.startsAt, timezone)} – ${time(booking.endsAt, timezone, false)}`], ["Klienti", booking.customer], ["Kontakti", booking.contact], ["Shënim", booking.note]]} />
      <Back entry={entry} read={read} /></li>)}</ul> : empty("Agjenti nuk krijoi asnjë rezervim."))}
    {view === "staff" && (staff.length ? <ul className={s.records}>{staff.map(({ entry, created }) => <li key={entry.id} className={s.record}>
      <h3>{entry.title}</h3>
      <ul className={s.items}>{created.questions.map((item, i) => <li key={`q${i}`}><span><strong>{item.question}</strong><small>{questionText(item.status)}</small></span><time>{time(item.at, created.timezone, false)}</time></li>)}
        {handed(created).map((action, i) => <li key={`h${i}`}><Action action={action} /><time>{time(action.at, created.timezone, false)}</time></li>)}</ul>
      <Back entry={entry} read={read} /></li>)}</ul> : empty("Asgjë nuk i kaloi stafit."))}
    {view === "actions" && (kept.length ? <ul className={s.records}>{kept.map(({ entry, created }) => <li key={entry.id} className={s.record}>
      <h3>{entry.title}</h3>
      <ul className={s.items}>{created.actions.map((action, i) => <li key={i}><Action action={action} /><time>{time(action.at, created.timezone, false)}</time></li>)}</ul>
      <Back entry={entry} read={read} /></li>)}</ul> : empty("Nuk ka ende veprime."))}
  </>;
}

const Back = ({ entry, read }: { entry: Entry; read: Open }) => <button type="button" className={`btn btn-ghost ${s.open}`} onClick={() => read(entry.id)}>Hap bisedën: {entry.title}</button>;
const Details = ({ rows }: { rows: [string, string | null][] }) => <dl className={lab.metrics}>{rows.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
function Action({ action }: { action: Created["actions"][number] }) {
  return <span data-outcome={action.outcome}><strong>{customerCapabilities[action.capability as keyof typeof customerCapabilities]?.label ?? action.capability}</strong><small>{actionText(action.point, action.reason)}</small></span>;
}
