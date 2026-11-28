"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/dashboard/icon";
import { Modal } from "@/components/modal/modal";
import { applyReorganizeAction, reviewKnowledgeAction } from "@/lib/knowledge/proposal-actions";
import type { ReorganizeChoice, ReorganizeItem, ReorganizeReview, ReviewedEntry } from "@/lib/knowledge/reorganize-review";

const labels: Record<ReorganizeItem["kind"], string> = {
  merge: "Bashko njohuritë", profile: "Kontrollo profilin", conflict: "Zgjidh mospërputhjen", instructions: "Zhvendos një fakt nga udhëzimet",
};
const sections = { contacts: "kontaktet", location: "adresën", hours: "orarin" } as const;
type Drafts = Record<string, ReorganizeChoice[]>;
type LoadedReview = ReorganizeReview & { baseRevision: number };
type Editor = { title: string; body: string };
const target = (entry: ReviewedEntry) => ({ id: entry.id, expected: entry.updatedAt });
const statusLabels = { active: "Në përdorim", off: "E çaktivizuar", pending: "Në pritje" } as const;

function ReviewItemModal({ item, review, base, onClose, onSave }: {
  item: ReorganizeItem; review: ReorganizeReview; base: string;
  onClose: () => void; onSave: (changes: ReorganizeChoice[]) => void;
}) {
  const entries = "entries" in item ? item.entries : [];
  const instructionQuote = "instructions" in item ? item.instructions : null;
  const lesson = item.kind === "conflict" && item.lessonIndex !== null ? review.lessons[item.lessonIndex] : null;
  const agent = instructionQuote ? review.agent : null;
  const knowledgeOnly = item.kind === "conflict" && !instructionQuote && !lesson;
  const [text, setText] = useState<Editor>(item.kind === "merge" ? { title: item.title, body: item.body } : { title: "", body: instructionQuote ?? "" });
  const [drafts, setDrafts] = useState<Record<string, Editor>>({});
  const [keep, setKeep] = useState("");
  const [profileConfirmed, setProfileConfirmed] = useState(false);
  const [factId] = useState(() => crypto.randomUUID());
  const [instructions, setInstructions] = useState(agent?.instructions ?? "");
  const [lessonEdit, setLessonEdit] = useState({
    instruction: lesson?.instruction ?? "", customerMessage: lesson?.customer_message ?? "", desiredResponse: lesson?.desired_response ?? "",
  });

  const choices: ReorganizeChoice[] = [];
  let valid = true;
  if (item.kind === "merge") {
    const kept = entries.find(entry => entry.id === item.keep);
    if (kept && text.title.trim().length >= 2 && text.body.trim().length >= 2)
      choices.push({ kind: "merge", keep: target(kept), ...text, off: entries.filter(entry => entry.id !== item.keep).map(target) });
  }
  if (item.kind === "profile" && item.stated && profileConfirmed)
    choices.push({ kind: "off", off: entries.map(target) });
  if (knowledgeOnly && keep) {
    const off = entries.filter(entry => entry.status === "active" && entry.id !== keep).map(target);
    const on = entries.find(entry => entry.id === keep && entry.status === "off");
    if (off.length || on) choices.push({ kind: "off", off, ...(on && { on: target(on) }) });
  }
  if (item.kind === "conflict" && !knowledgeOnly) {
    for (const entry of entries) {
      const draft = drafts[entry.id];
      if (!draft || (draft.title.trim() === entry.title.trim() && draft.body.trim() === entry.body.trim())) continue;
      valid &&= draft.title.trim().length >= 2 && draft.body.trim().length >= 2;
      choices.push({ kind: "knowledge", ...target(entry), ...draft });
    }
  }
  if (agent && instructions.trim() !== agent.instructions.trim()) {
    valid &&= Boolean(instructions.trim());
    if (item.kind === "instructions") valid &&= text.title.trim().length >= 2 && text.body.trim().length >= 2 && !instructions.includes(item.instructions);
    choices.push({ kind: "instructions", id: agent.id, expected: agent.updatedAt, instructions,
      ...(item.kind === "instructions" && { fact: { id: factId, ...text } }) });
  }
  if (lesson && (lessonEdit.instruction.trim() !== lesson.instruction.trim()
    || lessonEdit.customerMessage.trim() !== lesson.customer_message.trim() || lessonEdit.desiredResponse.trim() !== lesson.desired_response.trim())) {
    valid &&= Boolean(lessonEdit.instruction.trim() && (lesson.kind !== "example" || lessonEdit.customerMessage.trim() && lessonEdit.desiredResponse.trim()));
    choices.push({ kind: "lesson", id: lesson.id, revision: lesson.revision, ...lessonEdit });
  }

  return <Modal size="lg" title={labels[item.kind]} onClose={onClose} footer={<>
    <button type="button" className="btn btn-ghost" onClick={onClose}>Anulo</button>
    <button type="button" className="btn btn-primary" disabled={!valid || !choices.length} onClick={() => onSave(choices)}>Shto te ndryshimet</button>
  </>}>
    <div className="grid gap-4">
      {item.explanation && <p>{item.explanation}</p>}
      {knowledgeOnly && <p className="muted-copy">Zgjidh njohurinë që duhet të përdoret. Hyrjet e tjera çaktivizohen të plota.</p>}
      {entries.map(entry => <section key={entry.id} className="learn-block">
        <h3>{knowledgeOnly ? <label>
          <input type="radio" name="review-keep" checked={keep === entry.id} onChange={() => setKeep(entry.id)} /> {entry.title}
        </label> : entry.title} <small className="muted-copy"> · {statusLabels[entry.status]}</small></h3>
        <blockquote className="learn-quote">{entry.evidence}</blockquote>
        {item.kind === "conflict" && !knowledgeOnly
          ? <details><summary>Shiko ose ndrysho njohurinë</summary>
            <div className="grid gap-2 mt-2">
              <label className="form-label">Titulli<input className="field" maxLength={500} value={drafts[entry.id]?.title ?? entry.title}
                onChange={event => setDrafts({ ...drafts, [entry.id]: { body: drafts[entry.id]?.body ?? entry.body, title: event.target.value } })} /></label>
              <label className="form-label">Përmbajtja<textarea className="field" maxLength={8000} rows={6} value={drafts[entry.id]?.body ?? entry.body}
                onChange={event => setDrafts({ ...drafts, [entry.id]: { title: drafts[entry.id]?.title ?? entry.title, body: event.target.value } })} /></label>
            </div>
          </details>
          : <details><summary>Shiko gjithë njohurinë</summary><p className="learn-text">{entry.body}</p></details>}
      </section>)}
      {agent && <section className="learn-block">
        <h3>Udhëzimet e Agjentit</h3>
        <blockquote className="learn-quote">{instructionQuote}</blockquote>
        {item.kind === "instructions" && <p className="muted-copy">Hiqe faktin nga udhëzimet dhe ruaje si njohuri duke plotësuar fushat më poshtë. Hiq citimin e mësipërm përpara se të vazhdosh.</p>}
        <label className="form-label">Udhëzimet pas ndryshimit<textarea className="field" maxLength={8000} rows={8} value={instructions} onChange={event => setInstructions(event.target.value)} /></label>
      </section>}
      {lesson && item.kind === "conflict" && <section className="learn-block">
        <h3>{lesson.kind === "example" ? "Shembulli i përgjigjes" : "Mësimi"}</h3>
        <blockquote className="learn-quote">{item.lesson}</blockquote>
        <label className="form-label">Udhëzimi i mësimit<textarea className="field" maxLength={1500} rows={4} value={lessonEdit.instruction} onChange={event => setLessonEdit({ ...lessonEdit, instruction: event.target.value })} /></label>
        {lesson.kind === "example" && <>
          <label className="form-label">Pyetja e klientit<textarea className="field" maxLength={2000} rows={3} value={lessonEdit.customerMessage} onChange={event => setLessonEdit({ ...lessonEdit, customerMessage: event.target.value })} /></label>
          <label className="form-label">Përgjigjja e dëshiruar<textarea className="field" maxLength={3000} rows={4} value={lessonEdit.desiredResponse} onChange={event => setLessonEdit({ ...lessonEdit, desiredResponse: event.target.value })} /></label>
        </>}
      </section>}
      {(item.kind === "instructions" || item.kind === "merge") && <section className="learn-block">
        <h3>{item.kind === "merge" ? "Njohuria e bashkuar" : "Njohuria e re"}</h3>
        {item.kind === "merge" && <small className="muted-copy">Ruhet te “{entries.find(entry => entry.id === item.keep)?.title}”. Hyrjet e tjera çaktivizohen.</small>}
        <label className="form-label">Titulli<input className="field" maxLength={500} value={text.title} onChange={event => setText({ ...text, title: event.target.value })} /></label>
        <label className="form-label">Përmbajtja<textarea className="field" maxLength={8000} rows={6} value={text.body} onChange={event => setText({ ...text, body: event.target.value })} /></label>
      </section>}
      {item.kind === "profile" && <section className="learn-block">
        <Link className="inline-link" href={`${base}/agents/business#profile-${item.section}`}>Hap {sections[item.section]} te Biznesi</Link>
        {item.stated ? <label><input type="checkbox" checked={profileConfirmed} onChange={event => setProfileConfirmed(event.target.checked)} /> E kontrollova profilin. Mund të çaktivizohen njohuritë e listuara.</label>
          : <p>Plotësoje profilin, pastaj nis një shqyrtim të ri.</p>}
      </section>}
    </div>
  </Modal>;
}

export function ReorganizeReviewPanel({ slug }: { slug: string }) {
  const router = useRouter();
  const base = `/b/${encodeURIComponent(slug)}`;
  const [review, setReview] = useState<LoadedReview | null>(null);
  const [lastPage, setLastPage] = useState(0);
  const [busy, setBusy] = useState<"review" | "apply" | null>(null);
  const [open, setOpen] = useState<ReorganizeItem | null>(null);
  const [selected, setSelected] = useState<Drafts>({});
  const [confirming, setConfirming] = useState(false);
  const [requestId, setRequestId] = useState("");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const choices = Object.values(selected).flat();
  const targets = choices.flatMap(choice => {
    if (choice.kind === "merge") return [choice.keep.id, ...choice.off.map(item => item.id)];
    if (choice.kind === "off") return [...choice.off.map(item => item.id), ...(choice.on ? [choice.on.id] : [])];
    return [choice.id, ...(choice.kind === "instructions" && choice.fact ? [choice.fact.id] : [])];
  });
  const overlaps = new Set(targets).size < targets.length;

  async function run(page = 0) {
    setBusy("review"); setMessage(null);
    const result = await reviewKnowledgeAction(slug, page).catch(() => ({ error: "Rishikimi nuk u krye. Provo përsëri." }));
    setBusy(null);
    if ("error" in result) { setMessage({ text: result.error ?? "", error: true }); return; }
    setReview(result.review);
    setLastPage(result.review.page);
    setSelected({});
  }

  async function apply() {
    if (!review) return;
    setBusy("apply"); setMessage(null);
    const result = await applyReorganizeAction(slug, choices, requestId, review.baseRevision).catch(() => ({ error: "Ndryshimet nuk u zbatuan. Provo përsëri." }));
    setBusy(null);
    if ("error" in result) {
      setMessage({ text: result.error ?? "", error: true });
      if ("stale" in result && result.stale) { setConfirming(false); setReview(null); setSelected({}); }
      return;
    }
    setConfirming(false);
    setSelected({});
    setReview(null);
    setMessage({ text: result.success ?? "" });
    router.refresh();
  }

  return <section id="riorganizo" className="panel section-pad learn-reorganize" aria-labelledby="learn-reorganize-title">
    <header className="learn-source-head">
      <span className="profile-group-icon" aria-hidden="true"><Icon name="refresh" size={20} /></span>
      <div><h2 id="learn-reorganize-title">Rishiko dhe riorganizo</h2>
        <p className="muted-copy">Kontrollo njohuritë, udhëzimet dhe mësimet. Hap një gjetje për ta krahasuar dhe për të përgatitur ndryshimin.</p>
      </div>
    </header>
    {!review ? <div className="learn-actions">
      <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void run(lastPage)}>{busy === "review" ? "Po rishikohet…" : lastPage ? `Rishiko grupin ${lastPage + 1}` : "Rishiko tani"}</button>
      {lastPage > 0 && <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => void run()}>Nis nga grupi i parë</button>}
    </div> : <>
      <p className="muted-copy" role="status">
        Grupi {review.page + 1} nga {review.pages}. U lexuan {review.coverage.knowledge} nga {review.coverage.knowledgeTotal} njohuri dhe {review.coverage.lessons} nga {review.coverage.lessonsTotal} mësime aktive.
        {review.coverage.instructions && " Udhëzimet u përfshinë."}
        {review.coverage.textLimited && " Disa tekste të gjata u lexuan pjesërisht."}
        {review.pages > 1 && " Krahasimi i njohurive dhe mësimeve bëhet brenda grupit."}
      </p>
      {!review.items.length && <p role="status" className="muted-copy">Në materialin e lexuar nuk u gjetën ndryshime për të propozuar.</p>}
      {review.items.length > 0 && <ul className="learn-reorganize-list">
        {review.items.map(item => <li key={item.key} className={`is-${item.kind}`}>
          <div className="learn-reorganize-head"><strong>{labels[item.kind]}</strong>{selected[item.key] && <span className="status-badge status-connected">Gati për t’u zbatuar</span>}</div>
          <p className="learn-reorganize-why">{item.explanation || ("entries" in item ? item.entries.map(entry => entry.title).join(" · ") : item.instructions)}</p>
          <div className="learn-actions">
            {selected[item.key] ? <button type="button" className="btn btn-ghost" onClick={() => setSelected(Object.fromEntries(Object.entries(selected).filter(([key]) => key !== item.key)))}>Hiqe nga ndryshimet</button>
              : <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setOpen(item)}>Shqyrto</button>}
          </div>
        </li>)}
      </ul>}
      <footer className="learn-actions">
        {choices.length > 0 && <button type="button" className="btn btn-primary" disabled={busy !== null || choices.length > 20 || overlaps}
          onClick={() => { setRequestId(crypto.randomUUID()); setMessage(null); setConfirming(true); }}>Shqyrto dhe zbato ({choices.length})</button>}
        <button type="button" className="btn btn-ghost" disabled={busy !== null || choices.length > 0} onClick={() => void run(review.page)}>Rishiko përsëri</button>
        {review.pages > 1 && <>
          <button type="button" className="btn btn-ghost" disabled={busy !== null || choices.length > 0 || review.page === 0} onClick={() => void run(review.page - 1)}>Grupi paraardhës</button>
          <button type="button" className="btn btn-ghost" disabled={busy !== null || choices.length > 0 || review.page + 1 >= review.pages} onClick={() => void run(review.page + 1)}>Grupi pasues</button>
        </>}
        {busy === "review" && <small role="status">Po rishikohet…</small>}
        {overlaps && <small role="alert">Dy zgjedhje prekin të njëjtin material. Hiqe njërën dhe bëji korrigjimet bashkë në tjetrën.</small>}
        {choices.length > 20 && <small role="alert">Zgjidh deri në 20 ndryshime për një publikim.</small>}
        {choices.length > 0 && review.pages > 1 && <small>Zbatoji ose hiqi zgjedhjet përpara se të hapësh grupin tjetër.</small>}
      </footer>
    </>}
    {open && review && <ReviewItemModal item={open} review={review} base={base} onClose={() => setOpen(null)}
      onSave={changes => { setSelected({ ...selected, [open.key]: changes }); setOpen(null); }} />}
    {confirming && <Modal title="Zbato ndryshimet" size="md" dismissible={busy !== "apply"} onClose={() => setConfirming(false)} footer={<>
      <button type="button" className="btn btn-ghost" disabled={busy === "apply"} onClick={() => setConfirming(false)}>Kthehu</button>
      <button type="button" className="btn btn-primary" disabled={busy === "apply"} onClick={() => void apply()}>{busy === "apply" ? "Po zbatohen…" : "Zbato si një version"}</button>
    </>}>
      <p>Do të zbatohen {choices.length} ndryshime. Mund ta kthesh të gjithë versionin nga Historiku i ndryshimeve.</p>
      <ul className="mt-3 grid gap-2">{review?.items.filter(item => selected[item.key]).map(item => <li key={item.key}>
        <strong>{labels[item.kind]}</strong>{item.explanation && <p className="muted-copy">{item.explanation}</p>}
      </li>)}</ul>
      {message && <p role="alert" className="learn-error">{message.text}</p>}
    </Modal>}
    {message && !confirming && <p role={message.error ? "alert" : "status"} className={message.error ? "learn-error" : "knowledge-source-message"}>{message.text}</p>}
  </section>;
}
