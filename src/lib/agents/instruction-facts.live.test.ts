import { describe, expect, it } from "vitest";
import { proposeInstructionSplit, type CurrentSettings } from "./instruction-facts";

/** The real model reading instructions against the current settings. Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/agents/instruction-facts.live.test.ts
 * Instructions in several languages are test data; the runtime holds no phrase lists: the server only checks quotes,
 * setting keys and values. */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
const settings: CurrentSettings = { missingKnowledge: "wait", escalation: "handoff", language: "customer", tone: "warm", length: "concise", emoji: "light" };
const missing = (split: Awaited<ReturnType<typeof proposeInstructionSplit>>) => split.conflicts.filter((conflict) => conflict.setting === "missingKnowledge");

describe.skipIf(!live)("instruction check with the real model", () => {
  it.each([
    ["sq, Filiz Store 2 Dec", "Je asistenti i biznesit Filiz Store.\n\nNëse informacioni mungon, kërko ndihmën e stafit.\n\nKlienti porosit në website dhe paguan me kartë."],
    ["sq, paraphrase", "Je asistenti i Zana Store.\n\nKur nuk e di diçka, thuaji klientit që po e kalon te dikush nga ekipi ynë.\n\nPorositë merren vetëm me parapagim."],
    ["en", "You are the assistant of Zana Store.\n\nWhenever you can't answer a customer, pass them on to a member of our staff.\n\nOrders are prepaid only."],
    ["it", "Sei l'assistente di Zana Store.\n\nSe non trovi l'informazione, passa il cliente a una persona del team.\n\nGli ordini sono solo prepagati."],
  ])("finds that asking the staff for missing information goes against waiting for the owner (%s)", async (_case, instructions) => {
    const split = await proposeInstructionSplit(instructions, settings);
    expect(missing(split), JSON.stringify(split.conflicts)).toHaveLength(1);
    expect(missing(split)[0].wants).toBe("handoff");
    expect(instructions).toContain(missing(split)[0].quote);
  }, 90000);

  it("does not count a narrower staff rule as a conflict", async () => {
    const split = await proposeInstructionSplit("Je asistenti i Zana Store.\n\nPër porositë me logo të personalizuar, konfirmimin final e jep stafi pasi sheh foton.\n\nPorositë merren vetëm me parapagim.", settings);
    expect(missing(split), JSON.stringify(split.conflicts)).toEqual([]);
  }, 90000);

  it("does not report a conflict when the setting already does what the instructions ask", async () => {
    const split = await proposeInstructionSplit("Je asistenti i Zana Store.\n\nNëse informacioni mungon, kërko ndihmën e stafit.\n\nPorositë merren vetëm me parapagim.", { ...settings, missingKnowledge: "handoff" });
    expect(missing(split)).toEqual([]);
  }, 90000);

  it("removes a sentence that only repeats the tone setting and keeps the business's own rules", async () => {
    const instructions = "Je asistenti i Zana Store.\n\nPërgjigju me ton të ngrohtë dhe miqësor.\n\nPorositë merren vetëm me parapagim dhe dërgohen brenda 2 ditëve në Tiranë.";
    const split = await proposeInstructionSplit(instructions, settings);
    expect(split.repeats.map((repeat) => repeat.quote).join(" "), JSON.stringify(split)).toMatch(/ngrohtë/);
    expect(split.instructions).toContain("Je asistenti i Zana Store.");
  }, 90000);

  // The text the onboarding template wrote until 2 December, still in older businesses' instructions.
  it("counts the old template's lists and notes as repeats of the platform rules", async () => {
    const instructions = "Je asistenti i biznesit Filiz Store.\n\nProcesi i përshkruar nga biznesi: Klienti pyet për artikullin dhe e porosit në website. Ky përshkrim nuk konfirmon kryerjen e veprimeve; zbato vetëm veprimet që mbështeten nga mjetet dhe workflow-t e konfiguruara.\n\nQëllimet e Agjentit: T’u përgjigjet klientëve, T’i ndihmojë klientët të zgjedhin.\n\nAftësitë e kërkuara: përgjigjet mesazheve në instagram, rekomandon produkte nga katalogu, ia kalon stafit rastet e nevojshme.";
    const split = await proposeInstructionSplit(instructions, settings);
    expect(split.instructions, JSON.stringify(split.repeats)).not.toContain("Qëllimet e Agjentit");
    expect(split.instructions).not.toContain("Aftësitë e kërkuara");
    expect(split.instructions).toContain("Klienti pyet për artikullin dhe e porosit në website.");
    expect(split.conflicts).toEqual([]);
  }, 90000);

  it("does not count how to answer when something is not offered as a staff setting", async () => {
    const split = await proposeInstructionSplit("Je asistenti i Filiz Store.\n\n## Stili i mësuar nga bisedat\n- Kur nuk ke mundësi të ofrosh atë që kërkohet, thuaje shkurt çfarë ofrohet aktualisht dhe shpjego si mund të përdoret alternativa.\n- Kur klienti falënderon, përgjigju me mirësjellje.\n## Fund i stilit të mësuar", settings);
    expect(split.conflicts, JSON.stringify(split.conflicts)).toEqual([]);
  }, 90000);
});
