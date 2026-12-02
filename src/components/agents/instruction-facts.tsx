"use client";
import { useState } from "react";
import Link from "next/link";
import { checkInstructionFacts, moveInstructionFacts } from "@/lib/agents/instruction-facts-actions";
import type { InstructionConflict, InstructionFact, InstructionRepeat } from "@/lib/agents/instruction-facts";
import { reviewedSettings, withoutQuote } from "@/lib/agents/instruction-text";

type Proposal = { agentId: string; updatedAt: string; original: string; instructions: string; facts: InstructionFact[]; notes?: string[];
  repeats: InstructionRepeat[]; conflicts: InstructionConflict[] };
type Choice = "setting" | "instructions" | "later";

/**
 * "Kontrollo udhëzimet": the facts written into the instructions go to Njohuritë, the statements that only repeat a
 * setting or a platform rule leave them, and for each statement that goes against a setting the owner chooses which
 * one stays. Everything is applied together, as one version, only on confirmation.
 */
export function InstructionFacts({ slug }: { slug: string }) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "clean" | "moving">("idle");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [preview, setPreview] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);

  async function check() {
    setState("checking"); setMessage(null); setPreview(false);
    const result = await checkInstructionFacts(slug).catch(() => ({ error: "Kontrolli nuk u krye. Provo përsëri." }));
    if ("error" in result) { setMessage({ text: result.error, error: true }); setState("idle"); return; }
    setProposal(result.proposal);
    setChoices(result.proposal?.conflicts.map(() => "later" as Choice) ?? []);
    setNotes(result.notes);
    setState(result.proposal ? "idle" : "clean");
  }

  // The text that would be saved: the model's text, without each statement whose setting the owner keeps.
  const final = proposal ? proposal.conflicts.reduce((text, conflict, index) => choices[index] === "setting" ? withoutQuote(text, conflict.quote) : text, proposal.instructions) : "";
  const decided = proposal ? proposal.conflicts.filter((_, index) => choices[index] !== "later") : [];
  const anything = Boolean(proposal && (proposal.facts.length || proposal.repeats.length || decided.length));

  async function apply() {
    if (!proposal) return;
    setState("moving"); setMessage(null);
    const conflicts = proposal.conflicts.flatMap((conflict, index) => choices[index] === "later" ? [] : [{ quote: conflict.quote, setting: conflict.setting,
      current: conflict.current, wants: conflict.wants, choice: choices[index] as "setting" | "instructions" }]);
    const result = await moveInstructionFacts(slug, { agentId: proposal.agentId, updatedAt: proposal.updatedAt, instructions: proposal.instructions, facts: proposal.facts, conflicts })
      .catch(() => ({ error: "Ndryshimi nuk u ruajt. Provo përsëri." }));
    if ("error" in result) { setMessage({ text: result.error, error: true }); setState("idle"); return; }
    setProposal(null); setState("idle"); setMessage({ text: result.success });
  }

  return (
    <section className="panel section-pad instruction-facts" aria-labelledby="instruction-facts-title">
      <div className="instruction-facts-head">
        <div>
          <h2 id="instruction-facts-title">Kontrollo udhëzimet</h2>
          <p className="muted-copy">
            Gjen faktet që duhen te <Link className="instruction-facts-link" href={`/b/${slug}/knowledge`}>Njohuritë</Link>, pjesët që thjesht përsërisin
            një cilësim dhe ato që i kundërshtojnë cilësimet e kësaj faqeje.
          </p>
        </div>
        {!proposal && (
          <button type="button" className="btn btn-ghost" disabled={state === "checking"} onClick={() => void check()}>
            {state === "checking" ? "Duke kontrolluar…" : "Kontrollo udhëzimet"}
          </button>
        )}
      </div>
      {state === "clean" && <p className="instruction-facts-ok" role="status">✓ Udhëzimet nuk kanë fakte, përsëritje apo kundërshtime me cilësimet.</p>}
      {notes.length > 0 && <ul className="instruction-facts-notes">{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
      {proposal && (
        <div className="instruction-facts-proposal">
          {proposal.conflicts.length > 0 && <>
            <p><strong>{proposal.conflicts.length === 1 ? "1 pjesë kundërshton një cilësim" : `${proposal.conflicts.length} pjesë kundërshtojnë cilësimet`}.</strong> Zgjidh cilin ndjek Agjenti.</p>
            <ul>
              {proposal.conflicts.map((conflict, index) => {
                const setting = reviewedSettings[conflict.setting];
                return <li key={index} className="instruction-conflict">
                  <b>{setting.label}</b>
                  <blockquote>“{conflict.quote}”</blockquote>
                  <span>{conflict.reason}</span>
                  <fieldset className="instruction-conflict-choices">
                    <legend className="sr-only">Çfarë ndjek Agjenti për: {setting.label}</legend>
                    {([["setting", `Mbaj cilësimin: ${setting.values[conflict.current]}`, "Kjo pjesë hiqet nga udhëzimet."],
                      ["instructions", `Ndiq udhëzimin: ${setting.values[conflict.wants]}`, "Cilësimi ndryshon."],
                      ["later", "Lëre siç është", "Nuk ndryshon asgjë tani."]] as const).map(([value, label, hint]) => (
                      <label key={value} className="instruction-conflict-choice">
                        <input type="radio" name={`conflict-${index}`} checked={choices[index] === value} disabled={state === "moving"}
                          onChange={() => setChoices(list => list.map((item, at) => at === index ? value : item))} />
                        <span><b>{label}</b><small>{hint}</small></span>
                      </label>
                    ))}
                  </fieldset>
                </li>;
              })}
            </ul>
          </>}
          {proposal.repeats.length > 0 && <>
            <p><strong>{proposal.repeats.length === 1 ? "1 pjesë përsërit" : `${proposal.repeats.length} pjesë përsërisin`} atë që vendoset diku tjetër.</strong> Hiqen nga udhëzimet.</p>
            <ul>{proposal.repeats.map((repeat, index) => <li key={index}><span>“{repeat.quote}”</span><small>{repeat.reason}</small></li>)}</ul>
          </>}
          {proposal.facts.length > 0 && <>
            <p><strong>{proposal.facts.length === 1 ? "1 fakt" : `${proposal.facts.length} fakte`} brenda udhëzimeve.</strong> Kalojnë te Njohuritë, që çmimet dhe të dhënat të mbahen në një vend.</p>
            <ul>{proposal.facts.map((fact, index) => <li key={index}><strong>{fact.title}</strong><span>{fact.body}</span></li>)}</ul>
          </>}
          {final !== proposal.original.trim() && <>
            <button type="button" className="instruction-facts-more" onClick={() => setPreview(!preview)}>
              {preview ? "Fshih udhëzimet e reja" : "Shiko udhëzimet e reja"}
            </button>
            {preview && <pre className="instruction-facts-preview">{final}</pre>}
          </>}
          <p className="muted-copy">Ndryshimet ruhen si një version i ri; versioni i mëparshëm mund të rikthehet nga historiku.</p>
          <div className="instruction-facts-actions">
            <button type="button" className="btn btn-primary" disabled={state === "moving" || !anything} onClick={() => void apply()}>
              {state === "moving" ? "Duke zbatuar…" : "Zbato ndryshimet"}
            </button>
            <button type="button" className="btn btn-ghost" disabled={state === "moving"} onClick={() => setProposal(null)}>Jo tani</button>
          </div>
        </div>
      )}
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "instruction-facts-error" : "instruction-facts-ok"}>{message.text}</p>}
    </section>
  );
}
