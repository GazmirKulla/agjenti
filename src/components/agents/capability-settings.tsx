"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCustomerQuestions } from "@/lib/items/actions";
import { saveAgentBooking } from "@/lib/calendar/actions";
import { saveServiceBooking } from "@/lib/services/actions";
import { saveHandoffMessage } from "@/lib/agents/handoff-actions";
import { saveAgentBehavior } from "@/lib/agents/behavior-actions";
import { handoffMessageLimit } from "@/lib/agents/communication-policy";
import type { BusinessField } from "@/lib/items/fields";
import { Icon } from "@/components/dashboard/icon";

type Result = { error?: string; success?: string };
const Feedback = ({ result }: { result: Result }) => result.error ? <p className="form-feedback form-feedback-error" role="alert">{result.error}</p>
  : result.success ? <p className="form-feedback" role="status">{result.success}</p> : null;

type Question = { key?: string; label: string; type: BusinessField["type"]; options: string };
const types: Record<BusinessField["type"], string> = { text: "Tekst", number: "Numër", select: "Zgjedhje nga një listë", boolean: "Po / Jo", photo: "Foto nga klienti" };
const toQuestion = (f: BusinessField): Question => ({ key: f.key, label: f.label, type: f.type, options: (f.options ?? []).join(", ") });

/** The questions the agent asks a customer who orders; each product turns on the ones it uses. */
export function CustomerQuestionsEditor({ slug, questions }: { slug: string; questions: BusinessField[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Question[]>(questions.map(toQuestion));
  const [saved, setSaved] = useState(JSON.stringify(questions.map(toQuestion)));
  const [result, setResult] = useState<Result>({});
  const [pending, start] = useTransition();
  const update = (i: number, patch: Partial<Question>) => setRows(current => current.map((row, j) => j === i ? { ...row, ...patch } : row));
  // One empty row always waits at the end: typing in it adds the question and a new empty row appears.
  const [draft, setDraft] = useState<Question>({ label: "", type: "text", options: "" });
  const updateDraft = (patch: Partial<Question>) => {
    const next = { ...draft, ...patch };
    if (next.label.trim()) { setRows(current => [...current, next]); setDraft({ label: "", type: "text", options: "" }); }
    else setDraft(next);
  };
  const filled = rows.filter(r => r.label.trim());
  const save = () => start(async () => {
    setResult({});
    const payload = filled.map(r => ({ ...(r.key ? { key: r.key } : {}), label: r.label, type: r.type,
      options: r.type === "select" ? r.options.split(/[,;\n]/).map(o => o.trim()).filter(Boolean) : [] }));
    const response = await saveCustomerQuestions(slug, JSON.stringify(payload));
    setResult(response);
    if ("questions" in response && response.questions) { const next = response.questions.map(toQuestion); setRows(next); setSaved(JSON.stringify(next)); router.refresh(); }
  });
  const columns = { display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1.2fr) 40px", gap: 8 } as const;
  const box = { border: "1px solid var(--line)", borderRadius: 12, padding: 10, margin: 0 } as const;
  const fields = (row: Question, change: (patch: Partial<Question>) => void, remove?: () => void) => <>
    <div style={columns}>
      <input className="field" aria-label="Pyetja" value={row.label} maxLength={40} placeholder="P.sh. Teksti në bluzë" onChange={e => change({ label: e.target.value })} />
      <select className="field" aria-label="Lloji i përgjigjes" value={row.type} onChange={e => change({ type: e.target.value as Question["type"] })}>
        {Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {remove && <button type="button" className="btn btn-ghost" aria-label={`Hiq pyetjen ${row.label}`} onClick={remove}>×</button>}
    </div>
    {row.type === "select" && <input className="field" aria-label="Vlerat" value={row.options} placeholder="Vlerat, të ndara me presje: p.sh. Dhuratë, E thjeshtë" onChange={e => change({ options: e.target.value })} />}
  </>;
  return <div className="grid gap-2">
    {/* Asked in every order by the engine itself: shown so the owner sees the whole list, never edited here. */}
    {always.map(label => <div key={label} style={{ ...box, ...columns, background: "var(--paper)" }}>
      <input className="field" style={fixed} aria-label="Pyetja" value={label} readOnly disabled />
      <input className="field" style={fixed} aria-label="Lloji i përgjigjes" value="Pyetet gjithmonë" readOnly disabled />
    </div>)}
    {/* One list, so the empty row keeps its place (and the focus) when its first letter makes it a question. */}
    {[...rows, ...(rows.length < 12 ? [draft] : [])].map((row, i) => i === rows.length
      ? <fieldset key={`new-${i}`} className="grid gap-2" style={{ ...box, borderStyle: "dashed" }}>
          <legend className="sr-only">Pyetje e re</legend>
          {fields(draft, updateDraft)}
        </fieldset>
      : <fieldset key={row.key ?? `new-${i}`} className="grid gap-2" style={box}>
          <legend className="sr-only">Pyetja {i + 1}</legend>
          {fields(row, patch => update(i, patch), () => setRows(current => current.filter((_, j) => j !== i)))}
        </fieldset>)}
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button type="button" className="btn btn-primary" disabled={pending || JSON.stringify(filled) === saved} onClick={save}>{pending ? "Duke ruajtur…" : "Ruaj pyetjet"}</button>
    </div>
    <Feedback result={result} />
  </div>;
}
const always = ["Emri", "Telefoni", "Adresa e dorëzimit"];
const fixed = { background: "transparent", color: "var(--ink-muted)", cursor: "default" } as const;

/** Whether the agent books by itself, within the calendar's hours. */
export function AgentBookingSwitch({ slug, enabled }: { slug: string; enabled: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>({});
  const [pending, start] = useTransition();
  const toggle = (next: boolean) => start(async () => {
    setResult({});
    const response = await saveAgentBooking(slug, next, enabled);
    setResult(response);
    if (!response.error) router.refresh();
  });
  return <div className="grid gap-2">
    <label className="toggle-label">
      <span>Agjenti rezervon vetë<small>Sipas orarit të rezervimeve, për shërbimet që pranojnë rezervime. Konfirmon me klientin para çdo rezervimi.</small></span>
      <input className="switch-input" type="checkbox" checked={enabled} disabled={pending} onChange={e => toggle(e.target.checked)} />
    </label>
    <Feedback result={result} />
  </div>;
}

/** Which active services accept bookings, so the agent books without a trip to each service's form. */
export function ServiceBookingSwitches({ slug, services }: { slug: string; services: { id: string; name: string; booking_enabled: boolean; updated_at: string }[] }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>({});
  const [pending, start] = useTransition();
  const toggle = (service: { id: string; updated_at: string }, next: boolean) => start(async () => {
    setResult({});
    const response = await saveServiceBooking(slug, service.id, next, service.updated_at);
    setResult(response);
    if (!("error" in response)) router.refresh();
  });
  if (!services.length) return <p className="muted-copy">Nuk ka ende shërbime aktive. Shtoji te Shërbimet; Agjenti rezervon vetëm për shërbimet që pranojnë rezervime.</p>;
  return <div className="grid gap-2">
    <p className="muted-copy">Shërbimet që Agjenti rezervon:</p>
    {services.map(service => <label key={service.id} className="toggle-label">
      <span>{service.name}</span>
      <input className="switch-input" type="checkbox" aria-label={`${service.name} pranon rezervime`} checked={service.booking_enabled} disabled={pending} onChange={e => toggle(service, e.target.checked)} />
    </label>)}
    <Feedback result={result} />
  </div>;
}

/** What the agent tells the customer when it hands the conversation to staff; saved as a new version. */
export function HandoffMessageForm({ slug, message, updatedAt, fallback }: { slug: string; message: string; updatedAt: string; fallback: string }) {
  const router = useRouter();
  const [value, setValue] = useState(message);
  const [result, setResult] = useState<Result>({});
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    setResult({});
    const response = await saveHandoffMessage(slug, value, updatedAt);
    setResult(response);
    if (!response.error) router.refresh();
  });
  return <div className="grid gap-2">
    <label className="form-label">Çfarë i thotë klientit (opsionale)
      <small className="muted-copy">Bosh: “{fallback}” Agjenti e thotë në gjuhën e bisedës.</small>
      <textarea className="field" rows={2} maxLength={handoffMessageLimit} value={value} disabled={pending} onChange={e => setValue(e.target.value)} />
    </label>
    <div><button type="button" className="btn btn-primary" disabled={pending || value.trim() === message.trim()} onClick={save}>{pending ? "Duke ruajtur…" : "Ruaj mesazhin"}</button></div>
    <Feedback result={result} />
  </div>;
}

/** Whether the agent reads voice messages and videos, what it does when a customer needs a person, and when it does not know the answer. */
export function AgentBehaviorSetting({ slug, kind, value, platformDefault }: { slug: string; kind: "voice" | "escalation" | "missingKnowledge" | "nameFromChannel" | "derivedAnswers" | "priceNegotiation"; value: boolean | string | null;
  /** The business has not chosen this setting: the platform's default applies (shown so the owner knows it was not their choice). */
  platformDefault?: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result>({});
  const [pending, start] = useTransition();
  const save = (patch: { voice?: boolean; escalation?: string; missingKnowledge?: string; nameFromChannel?: boolean; derivedAnswers?: boolean; priceNegotiation?: "fixed" | "ask_owner" }) => start(async () => {
    setResult({});
    const response = await saveAgentBehavior(slug, patch);
    setResult(response);
    if (!response.error) router.refresh();
  });
  if (kind === "voice") return <div className="grid gap-2">
    <label className="toggle-label">
      <span>Lexo mesazhet zanore dhe videot<small>Agjenti e kthen në tekst atë që thotë klienti dhe i përgjigjet si një mesazhi të shkruar. Nga videoja kupton vetëm çfarë thuhet. Transkripti shfaqet te biseda.</small></span>
      <input className="switch-input" type="checkbox" checked={value === true} disabled={pending} onChange={e => save({ voice: e.target.checked })} />
    </label>
    <Feedback result={result} />
  </div>;
  if (kind === "nameFromChannel") return <div className="grid gap-2">
    <label className="toggle-label">
      <span>Merr emrin nga llogaria e bisedës<small>Nga Instagram ose WhatsApp, kur klienti nuk e jep. Klienti mund ta ndryshojë te përmbledhja.</small></span>
      <input className="switch-input" type="checkbox" checked={value === true} disabled={pending} onChange={e => save({ nameFromChannel: e.target.checked })} />
    </label>
    <Feedback result={result} />
  </div>;
  if (kind === "derivedAnswers") return <div className="grid gap-2">
    <label className="toggle-label">
      <span>Jep përgjigje të llogaritura nga burimet<small>P.sh. “a vjen deri të premten?” nga afati i dërgesës: Agjenti e thotë si vlerësim, jo si premtim. Fike nëse çdo përgjigje duhet të jetë e shkruar shprehimisht nga ti.</small></span>
      <input className="switch-input" type="checkbox" checked={value !== false} disabled={pending} onChange={e => save({ derivedAnswers: e.target.checked })} />
    </label>
    <Feedback result={result} />
  </div>;
  if (kind === "priceNegotiation") return <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
    <legend className="capability-part-title"><Icon name="knowledge" size={16} />Kur klienti kërkon ulje çmimi</legend>
    {value === null ? <small className="muted-copy">Pa cilësim: Agjenti e trajton si çdo pyetje tjetër që njohuritë mund ta kenë ose jo.</small> : null}
    {([["fixed", "Çmimet janë fikse", "Agjenti i thotë klientit me mirësjellje që çmimet nuk ulen."],
      ["ask_owner", "Përgjigjem unë", "Agjenti e trajton si pyetje për ty, sipas cilësimit të pyetjeve pa përgjigje."]] as const).map(([option, title, hint]) =>
      <label key={option} className="form-label" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <input type="radio" name="priceNegotiation" checked={value === option} disabled={pending} onChange={() => save({ priceNegotiation: option })} />
        <span><strong>{title}</strong><br /><small className="muted-copy">{hint}</small></span>
      </label>)}
    <Feedback result={result} />
  </fieldset>;
  if (kind === "missingKnowledge") return <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
    <legend className="capability-part-title"><Icon name="knowledge" size={16} />Kur njohuritë e biznesit nuk e kanë përgjigjen</legend>
    {platformDefault ? <small className="muted-copy">Nuk e ke zgjedhur ende: vlen parazgjedhja «Ia kthen përgjigjen më vonë». Mund të zgjedhësh një mënyrë tjetër.</small> : null}
    {([["wait", "Pret përgjigjen tënde", "Agjenti nuk i shkruan klientit për këtë pyetje. Ti merr njoftim te Kreu me pyetjen, dhe biseda shfaqet si e papërgjigjur."],
      ["acknowledge", "Ia kthen përgjigjen më vonë", "Agjenti i thotë klientit se do t’i kthejmë përgjigje pak më vonë dhe të njofton ty. Kur përgjigjja kërkon një vendim të biznesit, ia kalon stafit."],
      ["handoff", "Ia kalon stafit", "Agjenti i thotë klientit mesazhin e kalimit dhe nuk përgjigjet më derisa ta rifillosh bisedën."]] as const).map(([option, title, hint]) =>
      <label key={option} className="form-label" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
        <input type="radio" name="missingKnowledge" checked={value === option} disabled={pending} onChange={() => save({ missingKnowledge: option })} />
        <span><strong>{title}</strong><br /><small className="muted-copy">{hint}</small></span>
      </label>)}
    <Feedback result={result} />
  </fieldset>;
  const options = [["handoff", "Ia kalon stafit", "Agjenti i thotë klientit mesazhin e kalimit dhe nuk përgjigjet më derisa ta rifillosh bisedën."],
    ["notify", "Vetëm të njofton", "Agjenti vazhdon të përgjigjet dhe ti merr njoftim te paneli."],
    ["off", "Asgjë", "Agjenti vazhdon si zakonisht."]] as const;
  return <fieldset className="grid gap-2" style={{ border: 0, padding: 0, margin: 0 }}>
    <legend className="capability-part-title"><Icon name="chat" size={16} />Kur klienti ankohet, është vërtet i pakënaqur ose Agjenti nuk po e ndihmon</legend>
    <small className="muted-copy">Padurimin e lehtë dhe dyshimet para blerjes Agjenti i përgjigjet vetë, pa të njoftuar.</small>
    {options.map(([option, title, hint]) => <label key={option} className="form-label" style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
      <input type="radio" name="escalation" checked={value === option} disabled={pending} onChange={() => save({ escalation: option })} />
      <span><strong>{title}</strong><br /><small className="muted-copy">{hint}</small></span>
    </label>)}
    <Feedback result={result} />
  </fieldset>;
}
