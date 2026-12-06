import { listPromptFiles, placeholders } from "@/lib/ai/prompts/files";

/** The admin catalog of AI prompts: the files in /prompts, which is what the code
 * reads, parts included (the communication policy and the training rules among them).
 * {{…}} marks a part filled for each request. Read-only. */

export type PromptArea = "agjenti-i-klienteve" | "asistenti" | "udhezimet" | "burimet" | "katalogu" | "onboarding" | "trajnimi" | "fushatat";
export type PromptModel = "customer" | "assistant" | "utility" | "vision";
export type PromptEntry = {
  id: string;
  area: PromptArea;
  title: string;
  use: string;
  input?: string;
  output?: string;
  model: PromptModel;
  /** Parts filled for each request. */
  dynamic: string[];
  /** Where it is read: the prompt file, or the code that builds it. */
  file: string;
  code?: string;
  /** A piece of a larger prompt. */
  part: boolean;
  text: string;
};

export const PROMPT_AREAS: Record<PromptArea, { title: string; description: string }> = {
  "agjenti-i-klienteve": { title: "Agjenti i klientëve", description: "Bisedat me klientët në Instagram dhe WhatsApp: kuptimi i mesazhit, përgjigja, reagimet." },
  asistenti: { title: "Asistenti i pronarit", description: "Asistenti në panel që ndihmon pronarin të menaxhojë biznesin." },
  udhezimet: { title: "Udhëzimet e Agjentit", description: "Shkrimi dhe pastrimi i udhëzimeve të agjentit të klientëve." },
  burimet: { title: "Burimet dhe skanimi", description: "Leximi i Instagram-it, website-it dhe materialeve të biznesit." },
  katalogu: { title: "Katalogët dhe produktet", description: "Indeksimi i katalogëve, kërkimi në to dhe ndihma për produktet." },
  onboarding: { title: "Onboarding", description: "Pyetjet e para kur krijohet një biznes." },
  fushatat: { title: "Fushatat", description: "Tekstet e fushatave të pronarit dhe pëlqimi i klientëve për mesazhe marketingu." },
  trajnimi: { title: "Trajnimi nga bisedat", description: "Mësimi i stilit, ofertës dhe fakteve të biznesit nga bisedat e tij të vërteta me klientët." },
};

const models = new Set<PromptModel>(["customer", "assistant", "utility", "vision"]);

export function promptCatalog(): PromptEntry[] {
  return listPromptFiles().map((file): PromptEntry => ({
    id: file.path, area: file.path.split("/")[0] as PromptArea, part: file.path.includes("/pjeset/"),
    title: file.meta.titulli || file.path, use: file.meta.perdorimi || "",
    input: file.meta.merr, output: file.meta.kthen,
    model: models.has(file.meta.modeli as PromptModel) ? file.meta.modeli as PromptModel : "assistant",
    dynamic: placeholders(file.body), file: `prompts/${file.path}.md`, code: file.meta.kodi, text: file.body,
  }));
}
