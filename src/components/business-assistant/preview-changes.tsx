"use client";
import { useState } from "react";

type Change = { label: string; before?: string; after?: string };
const LONG = 220;

/** A long text shows its first lines; the owner opens the rest before approving. */
function Text({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LONG;
  return <div className={className}>
    <p data-clamped={long && !open || undefined}>{text}</p>
    {long && <button type="button" className="preview-change-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Më pak" : "Shfaq të gjithë"}</button>}
  </div>;
}

/**
 * What a prepared action would change, one block per line: what is there now (muted) beside what it becomes. Lines
 * without a previous value ("—"), or whose value stays the same, show only the value. Side by side when there is room, one under the other when not.
 */
export function PreviewChanges({ fields }: { fields: Change[] }) {
  return <ol className="preview-changes">
    {fields.map((field, i) => {
      // A value that stays as it is (the currency beside a new price) is shown once, never as a change to itself.
      const before = field.before && field.before !== "—" && field.before !== field.after ? field.before : null;
      return <li key={i} className="preview-change">
        <span className="preview-change-label">{field.label}</span>
        <div className="preview-change-body" data-pair={before ? true : undefined}>
          {before && <Text text={before} className="preview-change-before" />}
          {before && <span className="preview-change-arrow" aria-label="bëhet">→</span>}
          {field.after && <Text text={field.after} className="preview-change-after" />}
        </div>
      </li>;
    })}
  </ol>;
}
