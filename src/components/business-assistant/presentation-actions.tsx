"use client";

import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import type { DatasetOf, FormField } from "@/lib/presentation/protocol";
import { formatValue } from "@/lib/presentation/format";
import { CALCULATION_NOTICE, FORM_NOTICE, INPUT_ORIGIN_TEXT, calculationBasis, fieldValueText } from "@/lib/presentation/text";
import { actionReducer, initialAction, FINAL_PHASES, OUTCOME_TEXT, PHASE_LABEL, type ActionState } from "@/lib/presentation/action-lifecycle";
import { ConfirmationDialog } from "./confirmation-dialog";
import { PreviewChanges } from "./preview-changes";
import { useActions, type PrepareRequest } from "./action-adapter";
import { useViewReport } from "./interaction-adapter";
import "./presentation-actions.css";
import "./presentation-rich.css";

/**
 * Phase 4b components: a calculation the owner can change and a form for one registered operation, both ending, when
 * the reply is live, in the existing prepare → preview → confirm path (ConfirmationDialog). No formula, validation
 * rule or operation logic lives here: the calculation registry and the server own them (action-adapter.tsx).
 */

/** One action's lifecycle: prepare on the server, confirm in the existing dialog, show only what the server reported. */
function useActionRun() {
  const { slug, adapter } = useActions();
  const [state, dispatch] = useReducer(actionReducer, initialAction);
  // A second click while a request is out does nothing (the reducer also refuses it): one prepare, one confirm.
  const busy = useRef(false);
  const revision = useRef(0);
  revision.current = state.revision;
  useEffect(() => {
    const at = state.phase === "prepared" ? state.prepared?.expiresAt : undefined;
    if (!at) return;
    const timer = setTimeout(() => dispatch({ type: "expire", now: Date.now() }), Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [state.phase, state.prepared]);
  async function submit(request: PrepareRequest) {
    if (busy.current || !adapter.prepare) return;
    busy.current = true;
    const mine = revision.current;
    dispatch({ type: "submit" });
    try {
      const result = await adapter.prepare(slug, request);
      dispatch(result.ok ? { type: "prepared", revision: mine, prepared: result.prepared } : { type: "refused", revision: mine, message: result.message });
    } catch {
      dispatch({ type: "refused", revision: mine, message: "Ndryshimi nuk u përgatit. Asgjë nuk ndryshoi; provo përsëri." });
    } finally { busy.current = false; }
  }
  async function confirm() {
    if (busy.current || !adapter.confirm || !state.prepared) return;
    const prepared = state.prepared;
    if (prepared.expiresAt && prepared.expiresAt <= Date.now()) return dispatch({ type: "confirm", now: Date.now() });
    busy.current = true;
    dispatch({ type: "confirm", now: Date.now() });
    try {
      const result = await adapter.confirm(slug, prepared);
      dispatch({ type: "outcome", status: result.status, message: result.message });
    } catch {
      // No answer: the change may or may not have been made.
      dispatch({ type: "outcome", status: "uncertain" });
    } finally { busy.current = false; }
  }
  return { state, submit, confirm, cancel: () => dispatch({ type: "cancel" }), edit: () => dispatch({ type: "edit" }),
    canPrepare: Boolean(adapter.prepare && adapter.confirm) };
}

/** The action's state under its inputs: the button, the preview it prepared, the dialog, the outcome. */
function ActionFooter({ run, label, onSubmit, ready }: { run: ReturnType<typeof useActionRun>; label: string; onSubmit?: () => void; ready: boolean }) {
  const { state } = run;
  const [open, setOpen] = useState(false);
  useEffect(() => { if (state.phase === "prepared") setOpen(true); if (state.phase !== "prepared" && state.phase !== "executing") setOpen(false); }, [state.phase]);
  const again = state.phase === "draft" || state.phase === "cancelled" || state.phase === "expired" || state.phase === "failed";
  return <div className="presentation-action" data-phase={state.phase}>
    {state.phase !== "draft" && <p className="presentation-action-state" role="status" aria-live="polite">
      <span className="presentation-action-phase">{PHASE_LABEL[state.phase]}</span>
      {state.phase === "completed" ? <> {state.message ?? "Ndryshimi u ruajt."}</>
        : state.phase in OUTCOME_TEXT ? <> {OUTCOME_TEXT[state.phase as keyof typeof OUTCOME_TEXT]}{state.message ? ` ${state.message}` : ""}</> : null}
    </p>}
    {state.phase === "draft" && state.message && <p role="alert" className="presentation-action-error">{state.message}</p>}
    {state.phase === "prepared" && state.prepared && !open && <div className="presentation-action-prepared">
      <PreviewChanges fields={state.prepared.preview.fields} />
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>Shiko dhe konfirmo</button>
    </div>}
    {!FINAL_PHASES.includes(state.phase) && state.phase !== "prepared" && state.phase !== "executing" &&
      <button type={onSubmit ? "button" : "submit"} className="btn btn-primary" disabled={!ready || !again} aria-busy={state.phase === "preparing"} onClick={onSubmit}>
        {state.phase === "preparing" ? "Po përgatitet…" : state.phase === "draft" ? label : "Përgatit përsëri"}
      </button>}
    {open && state.prepared && <ConfirmationDialog preview={state.prepared.preview} busy={state.phase === "executing"} canConfirm recovered={false} error=""
      onConfirm={() => void run.confirm()} onClose={() => { if (state.phase === "prepared") run.cancel(); setOpen(false); }} />}
  </div>;
}

const step = (input: DatasetOf<"calculation">["inputs"][number]) => input.step ?? (input.unit === "percent" ? 1 : input.unit === "money" ? 10 : 1);
const unitText = (unit: string, currency?: string) => unit === "money" ? currency ?? "" : unit === "percent" ? "%" : "";

export function Calculator({ dataset, name }: { dataset: DatasetOf<"calculation">; name: string }) {
  const { adapter, live } = useActions();
  const start = useMemo(() => Object.fromEntries(dataset.inputs.map(i => [i.key, i.value])), [dataset]);
  const [values, setValues] = useState<Record<string, number | null>>(start);
  const report = useViewReport();
  const owner = useId();
  const run = useActionRun();
  const changed = dataset.inputs.filter(i => values[i.key] !== i.value).map(i => i.key);
  // The server's results for its own inputs; after a change, the registry's for the new ones.
  const result = useMemo(() => !changed.length || !adapter.calculate ? { outputs: Object.fromEntries(dataset.outputs.map(o => [o.key, o.value])) }
    : adapter.calculate(dataset.calculator, values), [values, changed.length, adapter, dataset]);
  // Only the live reply can be changed (a reload shows the values the server computed, without controls).
  const editable = live && Boolean(adapter.calculate) && !(["preparing", "executing", "completed", "uncertain"] as const).some(p => p === run.state.phase);
  // The changed inputs are what the owner now sees: the next message refers to them (active-view.ts); the server
  // verifies the signed calculation and recomputes. Back to the read values, the view is cleared.
  const descriptor = adapter.calculations?.[name];
  useEffect(() => {
    if (!report || !descriptor) return;
    const editableValues = Object.fromEntries(dataset.inputs.filter(i => i.editable).map(i => [i.key, values[i.key] ?? null]));
    report(changed.length ? { type: "applied", owner, view: { dataset: name, calculation: descriptor, inputs: editableValues } } : { type: "cleared", owner });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values]);
  const hypothetical = changed.length > 0 || dataset.inputs.some(i => i.origin === "hypothetical");
  const id = useId();
  const set = (key: string, raw: string) => {
    const n = Number(raw);
    if (raw.trim() !== "" && !Number.isFinite(n)) return;
    setValues(v => ({ ...v, [key]: raw.trim() === "" ? null : n }));
    run.edit();
  };
  return <section className="presentation-calculator" aria-labelledby={`${id}-t`}>
    <header><h3 id={`${id}-t`}>{dataset.label}</h3>
      <span className="presentation-badge" data-tone={hypothetical ? "warning" : "success"}>{hypothetical ? "Llogaritje hipotetike" : calculationBasis(dataset)}</span></header>
    <div className="presentation-calc-inputs">
      {dataset.inputs.map(input => {
        const value = values[input.key];
        const origin = changed.includes(input.key) ? "hypothetical" : input.origin;
        const can = editable && input.editable;
        return <div key={input.key} className="presentation-calc-input">
          <label htmlFor={`${id}-${input.key}`}>{input.label}<small> · {INPUT_ORIGIN_TEXT[origin]}</small></label>
          {can ? <div className="presentation-calc-control">
            {input.min !== undefined && input.max !== undefined && <input type="range" aria-label={`${input.label} (rrëshqitës)`} min={input.min} max={input.max} step={step(input)} value={value ?? input.min}
              onChange={e => set(input.key, e.target.value)} />}
            <span className="presentation-calc-number"><input id={`${id}-${input.key}`} className="field" type="number" inputMode="decimal" min={input.min} max={input.max} step={step(input)}
              value={value ?? ""} onChange={e => set(input.key, e.target.value)} />{unitText(input.unit, input.currency) && <span aria-hidden="true">{unitText(input.unit, input.currency)}</span>}</span>
          </div> : <output id={`${id}-${input.key}`}>{formatValue(value, input.unit, input.currency)}</output>}
        </div>;
      })}
    </div>
    <dl className="presentation-calc-outputs" aria-live="polite">
      {"error" in result ? <div><dt>Rezultati</dt><dd role="alert">{result.error}</dd></div>
        : dataset.outputs.map(o => <div key={o.key}><dt>{o.label}</dt><dd data-negative={(result.outputs[o.key] ?? 0) < 0 || undefined} data-missing={result.outputs[o.key] == null || undefined}>{formatValue(result.outputs[o.key] ?? null, o.unit, o.currency)}</dd></div>)}
    </dl>
    {changed.length > 0 && editable && <button type="button" className="btn btn-ghost presentation-calc-reset" onClick={() => { setValues(start); run.edit(); }}>Rikthe vlerat e lexuara</button>}
    {!editable && !FINAL_PHASES.includes(run.state.phase) && dataset.inputs.some(i => i.editable) && <p className="presentation-note">Vlerat nuk ndryshohen këtu: rezultati është ai që llogariti serveri.</p>}
    {dataset.note && <p className="presentation-note">{dataset.note}</p>}
    <p className="presentation-note">{CALCULATION_NOTICE}</p>
    {dataset.action && (live && run.canPrepare
      ? <ActionFooter run={run} label={dataset.action.label} ready={!("error" in result)}
          onSubmit={() => void run.submit({ kind: "calculation", operation: dataset.action!.operation, dataset: name, values })} />
      : <p className="presentation-note">{dataset.action.label}: kërkoje te Asistenti për ta përgatitur.</p>)}
  </section>;
}

type FormValue = string | number | boolean | null;
const initialValue = (f: FormField): FormValue => f.value ?? (f.type === "checkbox" ? false : f.type === "currency" || f.type === "select" || f.type === "radio" || f.type === "entity" ? null : "");
/** The input as the operation receives it: a number field a number (empty: absent), a range its two days. */
function inputOf(fields: FormField[], values: Record<string, FormValue>) {
  const input: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (v === null || v === "") continue;
    if ((f.type === "number" || f.type === "money") && typeof v === "string") { const n = Number(v.replace(",", ".")); input[f.key] = Number.isFinite(n) ? n : v; }
    else input[f.key] = v;
  }
  return input;
}

function Field({ field, value, onChange, disabled, id, currency }: { field: FormField; value: FormValue; onChange: (v: FormValue) => void; disabled: boolean; id: string; currency?: string }) {
  const common = { id, disabled, required: field.required, "aria-describedby": field.help ? `${id}-help` : undefined };
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  switch (field.type) {
    case "multiline": return <textarea {...common} className="field" rows={4} maxLength={field.maxLength} value={text} onChange={e => onChange(e.target.value)} />;
    case "number": case "money": return <span className="presentation-calc-number"><input {...common} className="field" type="number" inputMode="decimal" min={field.min} max={field.max}
      step="any" value={text} onChange={e => onChange(e.target.value)} />{field.type === "money" && (currency ?? field.currency) && <span aria-hidden="true">{currency ?? field.currency}</span>}</span>;
    case "select": case "currency": case "entity": return <select {...common} className="field" value={text} onChange={e => onChange(e.target.value || null)}>
      <option value="">Zgjidh…</option>{field.options!.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
    case "radio": return <span className="presentation-form-choices" role="radiogroup" aria-labelledby={`${id}-l`}>{field.options!.map(o =>
      <label key={o.value}><input type="radio" name={id} value={o.value} checked={value === o.value} disabled={disabled} onChange={() => onChange(o.value)} /> {o.label}</label>)}</span>;
    case "checkbox": return <input {...common} required={false} type="checkbox" checked={value === true} onChange={e => onChange(e.target.checked)} />;
    case "date": return <input {...common} className="field" type="date" value={text} onChange={e => onChange(e.target.value)} />;
    case "date_range": {
      const [from = "", to = ""] = text.split("/");
      return <span className="presentation-form-range">
        <input {...common} className="field" type="date" aria-label={`${field.label}: nga`} value={from} max={to || undefined} onChange={e => onChange(`${e.target.value}/${to}`)} />
        <input {...common} id={`${id}-to`} className="field" type="date" aria-label={`${field.label}: deri`} value={to} min={from || undefined} onChange={e => onChange(`${from}/${e.target.value}`)} />
      </span>;
    }
    default: return <input {...common} className="field" type="text" maxLength={field.maxLength} value={text} onChange={e => onChange(e.target.value)} />;
  }
}

export function OperationForm({ dataset }: { dataset: DatasetOf<"form"> }) {
  const { live } = useActions();
  const run = useActionRun();
  const [values, setValues] = useState<Record<string, FormValue>>(() => Object.fromEntries(dataset.fields.map(f => [f.key, initialValue(f)])));
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  // History or a reload: the form as it was offered, nothing to submit.
  if (!live || !run.canPrepare) return <section className="presentation-form" data-readonly aria-labelledby={`${id}-t`}>
    <h3 id={`${id}-t`}>{dataset.label}</h3>
    <dl>{dataset.fields.map(f => <div key={f.key}><dt>{f.label}</dt><dd>{fieldValueText(f, dataset)}</dd></div>)}</dl>
    <p className="presentation-note">Formular i një përgjigjeje të mëparshme: nuk dërgohet nga këtu. Kërkoje përsëri te Asistenti.</p>
  </section>;
  const locked = run.state.phase === "preparing" || run.state.phase === "executing" || FINAL_PHASES.includes(run.state.phase);
  return <form ref={form} className="presentation-form" aria-labelledby={`${id}-t`}
    onSubmit={e => { e.preventDefault(); if (form.current?.reportValidity()) void run.submit({ kind: "form", operation: dataset.operation, input: inputOf(dataset.fields, values) }); }}>
    <h3 id={`${id}-t`}>{dataset.label}</h3>
    {dataset.fields.map(f => {
      const fid = `${id}-${f.key}`;
      const control = <Field field={f} id={fid} value={values[f.key]} disabled={locked} currency={f.currencyField && typeof values[f.currencyField] === "string" ? values[f.currencyField] as string : undefined} onChange={v => { setValues(all => ({ ...all, [f.key]: v })); run.edit(); }} />;
      return f.type === "checkbox"
        ? <label key={f.key} className="presentation-form-check">{control} {f.label}{f.help && <small id={`${fid}-help`}>{f.help}</small>}</label>
        : <div key={f.key} className="presentation-form-field">
          <label className="form-label" id={`${fid}-l`} htmlFor={fid}><span>{f.label}{f.required && <span aria-hidden="true"> *</span>}</span></label>
          {control}
          {f.help && <small id={`${fid}-help`}>{f.help}</small>}
        </div>;
    })}
    <p className="presentation-note">{FORM_NOTICE}</p>
    {/* The form's own submit button: Enter and the browser's required hints behave as in any form. */}
    <ActionFooter run={run} label={dataset.submit ?? "Shiko ndryshimin"} ready />
  </form>;
}


export type { ActionState };
