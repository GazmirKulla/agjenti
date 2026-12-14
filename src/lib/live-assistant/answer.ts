export type AnswerPart = { kind: "text" | "code"; text: string; language: string };

/** Splits an answer at its Markdown code fences. While it is still being written the last fence may be open. */
export function answerParts(answer: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let part: AnswerPart = { kind: "text", text: "", language: "" };
  const close = () => {
    const text = part.kind === "code" ? part.text.replace(/\n$/, "") : part.text.trim();
    if (text) parts.push({ ...part, text });
  };
  for (const line of answer.split("\n")) {
    const fence = /^\s*```\s*([\w+#.-]*)\s*$/.exec(line);
    if (fence) {
      close();
      part = part.kind === "code" ? { kind: "text", text: "", language: "" } : { kind: "code", text: "", language: fence[1] };
    } else part.text += `${line}\n`;
  }
  close();
  return parts;
}
