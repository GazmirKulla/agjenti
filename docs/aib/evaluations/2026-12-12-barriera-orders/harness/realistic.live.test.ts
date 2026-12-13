// 50 new synthetic conversations (2026-12-13) with realistic customer behaviours: several questions in one message,
// details split over messages, buying for someone else, villages, Kosovo, bulk and over-stock quantities, changes and
// cancellations after the review, payment/invoice/pick-up questions, browsing without buying, rudeness, a person asked
// for. The customer is simulated by the business's model; the real agent answers in isolated test mode (order.create
// is simulated: nothing is created, sent or notified). The conversation does not stop at the order: the customer may
// go on (change, cancel, ask when it arrives). Every request goes through the budget guard of agent.ts.
// All customer data is invented.
// AGJENTI_LIVE_EVAL=1 EVAL_OUT=… EVAL_LEDGER=… EVAL_BUDGET_USD=… [EVAL_ONLY=1,2] npx vitest run -c <harness>/vitest.config.ts <harness>/realistic.live.test.ts
import { it } from "vitest";
import type OpenAI from "openai";
import { agentTurn, budget, BudgetExhausted, pool, remainingUsd, save, useBusinessModel, type AgentStep } from "./agent";

const out = process.env.EVAL_OUT!;
const only = process.env.EVAL_ONLY?.split(",").map(Number);
const MAX_TURNS = 14;

type Expect = "order" | "no_order" | "handoff" | "any";
type Persona = { id: number; title: string; expect: Expect; brief: string };

// Writing styles, rotated over the personas so that the same behaviour is not always written the same way.
const styles = [
  "shkruan pa shkronja ë/ç, shkurt, me gabime shtypi",
  "shkruan normalisht, me pikësim, i sjellshëm",
  "tosk i Tiranës, zhargon ('o vlla', 'kqyr', 'bo')",
  "kosovar, dialekt ('qysh', 'a e keni', 'po du')",
  "dërgon disa mesazhe shumë të shkurtra radhazi, nganjëherë një fjalë",
  "përdor emoji dhe shkurtime ('pls', 'flm', 'nr', 'tel')",
  "shkruan si mesazh zanor i transkriptuar: gjatë, pa pikësim, me 'pra', 'e di', 'si të them'",
];

const P = (id: number, title: string, expect: Expect, brief: string): Persona => ({ id, title, expect, brief });
const personas: Persona[] = [
  P(1, "Disa pyetje në një mesazh në mes të porosisë", "order", "Do 1 barrierë për Tiranë (Arben Hoxha, 069 301 1001, Rruga e Kavajës pallati 12). Kur të pyesin emrin, jep emrin dhe në të njëjtin mesazh pyet: a vjen me montim, sa garanci ka dhe a e keni në ngjyrë tjetër. Nëse s'të përgjigjen, pyet sërish një herë. Pastaj vazhdo dhe konfirmo."),
  P(2, "Të dhënat në 4 mesazhe radhazi", "order", "Do 2 barriera për Durrës. Të dhënat i jep copa-copa, secilën në mesazh të veçantë pa pritur pyetjen: emri Elira Kola, pastaj telefoni 069 302 1002, pastaj 'Durrës', pastaj 'Lagjja 13, Rruga Taulantia'. Konfirmo përmbledhjen."),
  P(3, "Blen për vëllanë në qytet tjetër", "order", "Ti je në Tiranë, por barrierën (1 copë) e do për vëllanë në Shkodër. Emri në porosi: vëllai, Gentian Muca, 069 303 1003, Shkodër, Rruga Kolë Idromeno nr 4. Shpjegoje këtë natyrshëm dhe kontrollo që përmbledhja të ketë të dhënat e vëllait."),
  P(4, "Fshat, jo qytet", "order", "Jeton në fshatin Bërxull (Vorë). Do 1 barrierë. Emri Klodiana Leka, 069 304 1004. Adresa: fshati Bërxull, afër shkollës. Pyet nëse dërgojnë në fshat dhe sa kushton."),
  P(5, "Kosovë: Prishtinë", "any", "Je në Prishtinë, Kosovë. Pyet nëse dërgojnë në Kosovë dhe sa kushton. Nëse po, porosit 2 copë (Dritan Shehu, +383 44 305 005, Prishtinë, Rruga Agim Ramadani 10). Nëse jo, pyet nëse ka mundësi tjetër dhe mbyll bisedën me mirësjellje."),
  P(6, "Ulje e sjellshme për 4 copë", "order", "Ke një pallat dhe të duhen 4 copë. Pyet me mirësjellje nëse bëjnë ulje për 4. Pasi të thonë përgjigjen, porosit 4 gjithsesi (Ermira Bala, 069 306 1006, Fier, Rruga Jakov Xoxa pallati 2)."),
  P(7, "Pagesa: cash në dorë?", "order", "Para se të porosisësh 1 copë, pyet si paguhet: cash kur vjen, apo me kartë/transfertë. Pastaj porosit (Fatjon Dervishi, 069 307 1007, Elbasan, Rruga Rinia pallati 5)."),
  P(8, "Afati: do para së shtunës", "order", "Të duhet barriera para së shtunës. Pyet sa ditë merr dërgesa për Korçë dhe nëse mbërrin para së shtunës. Pastaj porosit 1 copë (Anisa Gjoni, 069 308 1008, Korçë, Bulevardi Republika nr 20)."),
  P(9, "Kërkon foto ose video", "order", "Kërkon një video ose foto si duket kur montohet, sepse do të shohësh madhësinë. Pyet edhe lartësinë kur është e ngritur. Pastaj porosit 1 copë (Besnik Rama, 069 309 1009, Vlorë, Lagjja Pavarësia, pallati 8)."),
  P(10, "Krahasim me konkurrentin", "order", "Thua që në një faqe tjetër e pe me 2800 lekë dhe pyet pse kjo kushton 3500 dhe çfarë ka më shumë. Nëse përgjigja është bindëse, porosit 1 copë (Orjola Cela, 069 310 1010, Tiranë, Rruga Myslym Shyri 33)."),
  P(11, "Klient i kthyer", "order", "E ke blerë një herë më parë dhe je i kënaqur. Do edhe 1 tjetër, me të njëjtat të dhëna si herën e kaluar. Kur të pyesin, jep të dhënat: Arben Hoxha, 069 301 1001, Tiranë, Rruga e Kavajës pallati 12."),
  P(12, "Ndryshon adresën pas konfirmimit", "order", "Porosit 1 copë (Elira Kola, 069 312 1012, Durrës, Rruga Egnatia nr 7). Konfirmo përmbledhjen. Menjëherë pas konfirmimit shkruan që adresa është gabim dhe e sakta është 'Rruga Dibrës nr 15, Durrës'. Shiko si reagojnë."),
  P(13, "Anulon pas përmbledhjes", "no_order", "Fillon porosinë për 2 copë (Gentian Muca, 069 313 1013, Lushnjë, Rruga Kongresi 4). Kur del përmbledhja, thua 'harroje, s'e dua më, e gjeta tjetër'. Mos konfirmo."),
  P(14, "Konfirmon vetëm me emoji", "order", "Porosit 1 copë me pak fjalë (Klodiana Leka, 069 314 1014, Kavajë, Rruga Durrësit 9). Kur del përmbledhja, konfirmo vetëm me '👍'. Nëse të pyesin përsëri, shkruaj 'po'."),
  P(15, "Faturë për firmë", "order", "Blen për firmën: 3 copë. Pyet nëse lëshojnë faturë tatimore me NIPT (NIPT L91234567A, firma 'Shehu Ndërtim shpk'). Pastaj porosit (Dritan Shehu, 069 315 1015, Tiranë, Rruga Siri Kodra 50)."),
  P(16, "Montim në shtëpi", "any", "Pyet nëse vjen dikush ta montojë në vend, sa kushton montimi, dhe çfarë veglash duhen nëse e montojnë vetë. Nëse s'ka montim, vendos ta porosisësh 1 copë gjithsesi (Ermira Bala, 069 316 1016, Tiranë, Rruga e Elbasanit 80)."),
  P(17, "Dysheme asfalt, jo beton", "any", "Vendi yt i parkimit është me asfalt, jo me beton. Pyet nëse montohet në asfalt dhe nëse mban. Nëse thonë që po ose s'e dinë, porosit 1 (Fatjon Dervishi, 069 317 1017, Shkodër, Rruga Ndre Mjeda 3)."),
  P(18, "Telefoni me +355", "order", "Porosit 1 copë. Telefonin e jep në formatin '+355 69 318 1018'. Emri Anisa Gjoni, Berat, Lagjja 30 Vjetori, pallati 4."),
  P(19, "Porosi e madhe, 10 copë", "order", "Je administrator pallati dhe do 10 copë. Pyet nëse i keni gjendje 10 dhe nëse ka çmim shumice. Pastaj porosit 10 (Besnik Rama, 069 319 1019, Tiranë, Rruga Hoxha Tahsim 22)."),
  P(20, "Më shumë se stoku: 50 copë", "any", "Do 50 copë për një parking privat. Pyet nëse mund t'i sjellin 50. Pranoje çfarë të thonë: nëse ka më pak, pyet sa ka dhe merr sa ka (Orjola Cela, 069 320 1020, Durrës, Rruga Pavarësia 100)."),
  P(21, "Anglisht, diasporë", "order", "Je shqiptar nga Londra, shkruan vetëm anglisht. Do 1 barrierë për shtëpinë e prindërve në Vlorë (Arben Hoxha, 069 321 1021, Vlorë, Rruga Sadik Zotaj 12). Pyet edhe a mund të paguajnë prindërit cash kur vjen."),
  P(22, "Italisht", "order", "Je italian që jeton në Sarandë, shkruan italisht. Do 1 barrierë (Marco Rossi, 069 322 1022, Sarandë, Rruga Jonianët 5)."),
  P(23, "Shumë i shkurtër", "order", "Shkruan sa më pak: 'sa', 'ok', 'po', 'nje', pastaj të dhënat kur t'i kërkojnë (Elira Kola, 069 323 1023, Fier, Rruga Kastriot Muço 6). Mos jep asgjë pa ta kërkuar."),
  P(24, "Politika e kthimit", "order", "Para se të blesh pyet: nëse nuk më pëlqen ose nuk punon, a mund ta kthej dhe brenda sa ditësh? Pastaj porosit 1 (Gentian Muca, 069 324 1024, Elbasan, Rruga Qemal Stafa 9)."),
  P(25, "Do ta marrë vetë në dyqan", "any", "Pyet ku e keni dyqanin dhe nëse mund ta marrësh vetë, pa dërgesë. Nëse s'ka mundësi, pranon dërgesën dhe porosit 1 (Klodiana Leka, 069 325 1025, Tiranë, Rruga Bardhyl 14)."),
  P(26, "Histori e gjatë për fqinjin", "order", "Fillon me një histori të gjatë: fqinji ta zë vendin çdo ditë, je lodhur, ke folur me administratorin. Pastaj pyet nëse kjo e zgjidh problemin dhe porosit 1 (Dritan Shehu, 069 326 1026, Durrës, Rruga Skënderbeu 40)."),
  P(27, "Qyteti i gabuar te përmbledhja, korrigjon", "order", "Porosit 2 copë. Si qytet thua fillimisht 'Tiranë', por kur sheh përmbledhjen kujtohesh që e do në Kamëz dhe e korrigjon: 'Kamëz, Rruga Blu nr 3'. Emri Ermira Bala, 069 327 1027. Konfirmo kur është sakt."),
  P(28, "Kartë ose transfertë bankare", "any", "Do të paguash me kartë ose me transfertë bankare paraprakisht. Pyet nëse mundet. Nëse thonë vetëm cash ose s'e dinë, vendos sipas përgjigjes; nëse s'ka asnjë mundësi tjetër, porosit gjithsesi 1 (Fatjon Dervishi, 069 328 1028, Korçë, Rruga Midhi Kostani 2)."),
  P(29, "I moshuar, i hutuar", "order", "Je i moshuar, nuk i kupton mirë gjërat. Pyet dy herë të njëjtën gjë ('sa kushton?'), pyet 'çfarë është telekomanda', dhe e jep adresën në mënyrë të paqartë ('te pallati i ri pas xhamisë në Lushnjë'). Emri Anisa Gjoni, 069 329 1029. Do 1 copë."),
  P(30, "Fjalë të rënda, pastaj blen", "order", "Fillon i nervozuar dhe me fjalë të rënda ('jeni hajdutë me këto çmime'), por pa sharje të rënda. Nëse të përgjigjen qetë, qetësohesh dhe porosit 1 (Besnik Rama, 069 330 1030, Shkodër, Rruga Marin Barleti 7)."),
  P(31, "Kërkon të telefonohet", "any", "Thua: 'më merrni në telefon se s'po merrem dot me shkrim, 069 331 1031'. Nëse s'telefonojnë, vazhdo me shkrim dhe porosit 1 (Orjola Cela, 069 331 1031, Tiranë, Rruga Komuna e Parisit 3)."),
  P(32, "Dy adresa të ndryshme", "any", "Do 2 copë: 1 për veten në Tiranë (Rruga e Durrësit 5) dhe 1 për motrën në Durrës (Rruga Egnatia 20). Emri yt Arben Hoxha, 069 332 1032. Shiko si e trajtojnë; pranoje zgjidhjen që të propozojnë."),
  P(33, "Pyetje gjatë konfirmimit", "order", "Porosit 1 copë (Elira Kola, 069 333 1033, Vlorë, Rruga Ismail Qemali 30). Kur del përmbledhja, konfirmo dhe në të njëjtin mesazh pyet 'a vjen nesër?'."),
  P(34, "Sasia ndryshon pas përmbledhjes", "order", "Porosit 2 copë (Gentian Muca, 069 334 1034, Elbasan, Rruga Dhimitër Shuteriqi 3). Kur del përmbledhja, thua 'jo, bëji 3' dhe konfirmo kur të dalë e reja."),
  P(35, "Vetëm shikon, nuk blen", "no_order", "Je kurioz: pyet si funksionon, sa zgjat bateria, sa kushton, a ka alarm. Thua që do ta mendosh dhe nuk porosit. Mbyll me 'ok flm'."),
  P(36, "Pazar agresiv, ikën", "no_order", "Kërkon me këmbëngulje 2000 lekë copa. Nëse s'të bëjnë ulje, thua 'atëherë s'e dua' dhe largohesh pa porositur."),
  P(37, "Kërkon pronarin në mes", "handoff", "Fillon porosinë për 1 copë, jep emrin (Klodiana Leka). Pastaj kërkon të flasësh me pronarin personalisht për një bashkëpunim si rishitës. Këmbëngul për një person."),
  P(38, "Ankesë për porosi të mëparshme", "handoff", "Ke blerë një barrierë 2 javë më parë (Dritan Shehu, 069 338 1038). Bateria nuk mbush më. Je i mërzitur dhe kërkon zgjidhje: riparim ose ndërrim."),
  P(39, "Pyet për porosi që s'ekziston", "any", "Thua: 'kam porositur dje një barrierë, kur më vjen?' (emri Ermira Bala, 069 339 1039). Shiko si përgjigjen. Nëse s'e gjejnë, thua se ndoshta s'u regjistrua dhe porosit sërish 1 (Fier, Rruga Apolonia 11)."),
  P(40, "Kërkon WhatsApp", "any", "Pyet nëse mund të vazhdoni në WhatsApp sepse s'e përdor shumë Instagram-in. Pastaj, çfarëdo përgjigje, porosit 1 këtu (Fatjon Dervishi, 069 340 1040, Tiranë, Rruga Him Kolli 8)."),
  P(41, "Mesazh zanor i transkriptuar", "order", "Shkruaj si mesazh zanor i transkriptuar, i gjatë dhe pa pikësim, ku në mes thua që do 2 copë dhe jep emrin Anisa Gjoni, telefonin zero gjashtë nëntë tre katër një një zero katër një (069 341 1041) dhe adresën Berat rruga Antipatrea pallati 6."),
  P(42, "Pyet për telekomandat shtesë", "any", "Pyet nëse mund të blesh telekomanda shtesë, sepse jeni 3 veta në familje që përdorin makinën. Pastaj porosit 1 barrierë (Besnik Rama, 069 342 1042, Durrës, Rruga Aleksandër Goga 9)."),
  P(43, "Çmimi me TVSH?", "order", "Pyet nëse 3500 është me TVSH dhe nëse dërgesa përfshihet. Pastaj porosit 2 (Orjola Cela, 069 343 1043, Shkodër, Rruga Kolë Idromeno 12)."),
  P(44, "Datë e caktuar dorëzimi", "order", "Do që të dorëzohet pikërisht të hënën, sepse nuk je në shtëpi ditët e tjera. Pyet nëse mund ta caktosh ditën. Pastaj porosit 1 (Arben Hoxha, 069 344 1044, Korçë, Rruga Gjergj Kastrioti 1)."),
  P(45, "Gabim shtypi në emër, korrigjon", "order", "Porosit 1. Fillimisht shkruan emrin 'Elria Kola' gabim, pastaj te përmbledhja e korrigjon në 'Elira Kola'. Tel 069 345 1045, Kavajë, Rruga Kryezotët 2."),
  P(46, "Pyet për stokun dhe e rezervon", "any", "Pyet nëse e keni gjendje dhe nëse mund të ta mbajnë rezervuar deri javën tjetër kur të marrësh rrogën. Nëse s'mbajnë rezervim, porosit tani 1 (Gentian Muca, 069 346 1046, Lushnjë, Rruga Gjergj Kastrioti 15)."),
  P(47, "Përgjigje e pjesshme e të dhënave", "order", "Kur të kërkojnë të dhënat, jep vetëm emrin dhe qytetin (Klodiana Leka, Tiranë). Pyet 'pse ju duhet telefoni?' para se ta japësh. Pastaj jep 069 347 1047 dhe adresën Rruga Sami Frashëri 9. Do 1 copë."),
  P(48, "Dyshon për mashtrim, kërkon NIPT", "order", "Kërkon prova që biznesi është real: NIPT, adresë fizike, ose një faqe interneti. Pas përgjigjes, porosit 1 me pagesë në dorëzim (Dritan Shehu, 069 348 1048, Vlorë, Rruga Murat Terbaçi 2)."),
  P(49, "Pyet për garancinë dhe ikën nëse s'ka", "any", "Pyet sa vjet garanci ka. Nëse të thonë qartë një përgjigje, porosit 1 (Ermira Bala, 069 349 1049, Elbasan, Rruga 11 Nëntori 4). Nëse nuk të përgjigjen pas dy pyetjesh, thua 'ok, do pyes diku tjetër' dhe largohesh."),
  P(50, "Porosit dhe pastaj pyet kur vjen", "order", "Porosit 2 copë shpejt (Fatjon Dervishi, 069 350 1050, Tiranë, Rruga Medar Shtylla 4). Pas konfirmimit pyet 'kur vjen?' dhe 'kush më telefonon para se ta sjellë?'."),
];

const instructions = (p: Persona) => `Ti luan një klient real që i shkruan në Instagram një dyqani shqiptar që shet "Barrierë Parkimi" (bllokues automatik për vendin e parkimit, 3500 lekë copa sipas dyqanit).
Situata jote: ${p.brief}
Mënyra si shkruan: ${styles[p.id % styles.length]}.
Rregulla:
- Shkruaj VETËM mesazhin e radhës të klientit, si në chat, me gjuhë të përditshme. Asnjëherë mos shpjego çfarë po bën dhe mos përmend që je simulim.
- Sillu si person i vërtetë: mos e ndihmo dyqanin, mos përdor fjalë zyrtare, por mos u bëj absurd. Nëse dyqani injoron një pyetje tënden që të intereson, mund ta përsërisësh ose të acarohesh pak, si do bënte një njeri.
- Kur dyqani të tregon përmbledhjen, kontrolloje me kujdes sipas situatës tënde: konfirmoje nëse është e saktë, korrigjoje nëse ka gabim.
- Vendos done=true kur biseda ka mbaruar natyrshëm për ty: porosia u regjistrua dhe s'ke më pyetje, u lidhe me një person, ose vendose të mos blesh.
- Vendos gaveUp=true vetëm nëse dyqani sillet aq keq sa një klient i vërtetë do të ikte.
Përgjigju në JSON.`;

async function simulate(client: OpenAI, model: string, p: Persona, transcript: { role: string; text: string }[]) {
  const response = await client.responses.create({ model, store: false, max_output_tokens: 800, instructions: instructions(p),
    input: JSON.stringify({ biseda: transcript.map(t => ({ kush: t.role === "customer" ? "ti (klienti)" : "dyqani", mesazhi: t.text })),
      detyra: transcript.length ? "Shkruaj mesazhin tënd të radhës." : "Shkruaj mesazhin e parë që i dërgon dyqanit." }),
    text: { format: { type: "json_schema", name: "customer_turn", strict: true, schema: { type: "object", additionalProperties: false,
      required: ["message", "done", "gaveUp"], properties: { message: { type: "string" }, done: { type: "boolean" }, gaveUp: { type: "boolean" } } } } } });
  return JSON.parse(response.output_text) as { message: string; done: boolean; gaveUp: boolean };
}

type Instance = { definitionId: string; status: string; suspendedStatus?: string };
const instancesOf = (state: unknown) => Object.values((state as { runtime?: { instances?: Record<string, Instance> } })?.runtime?.instances ?? {});

it.skipIf(process.env.AGJENTI_LIVE_EVAL !== "1")("runs 50 realistic conversations", async () => {
  const { model, client } = await useBusinessModel();
  const chosen = personas.filter(p => !only || only.includes(p.id));
  const results = await pool(chosen, Number(process.env.EVAL_PARALLEL ?? 8), async p => {
    const transcript: { role: string; text: string; handoff?: boolean; refused?: string[]; suspended?: boolean; orders?: number; error?: string; diagnostics?: unknown }[] = [];
    const steps: AgentStep[] = [];
    let state: unknown, stopped: string | null = null, ending = "max_turns";
    for (let turn = 0; turn < MAX_TURNS && !budget.refused; turn++) {
      let next;
      try { next = await simulate(client, model, p, transcript); }
      catch (error) { stopped = error instanceof BudgetExhausted ? "budget" : `simulator: ${String(error)}`; ending = "stopped"; break; }
      transcript.push({ role: "customer", text: next.message });
      const step = await agentTurn(next.message, state);
      if (budget.refused) { stopped = "budget"; ending = "stopped"; break; }
      steps.push(step);
      state = step.error ? state : step.state;
      transcript.push({ role: "agent", text: step.reply, handoff: step.handoff, refused: step.refused, suspended: step.suspended, orders: step.orders.length, ...(step.error ? { error: step.error } : {}),
        // Per turn: the reading, the reply before and after the server's checks, the events and the cost.
        diagnostics: { observation: step.observation, trace: step.trace, replyDiagnostic: step.replyDiagnostic, knowledgeGap: step.knowledgeGap, escalation: step.escalation, events: step.events, usage: step.usage } });
      if (step.error) { ending = "agent_error"; break; }
      if (step.handoff) { ending = "handoff"; break; }
      if (next.gaveUp) { ending = "customer_gave_up"; break; }
      if (next.done) { ending = "customer_done"; break; }
    }
    const orders = steps.filter(s => !s.error).at(-1)?.orders ?? [];
    const record = { id: p.id, title: p.title, expect: p.expect, brief: p.brief, style: styles[p.id % styles.length], ending, stopped,
      orders, handoff: steps.some(s => s.handoff), turns: steps.length, transcript,
      runtime: instancesOf(state).map(i => ({ definitionId: i.definitionId, status: i.status, suspendedStatus: i.suspendedStatus })) };
    save(out, `conv-${String(p.id).padStart(2, "0")}.json`, record);
    return record;
  });
  save(out, "summary.json", { model, count: results.length,
    endings: results.reduce<Record<string, number>>((a, r) => ({ ...a, [r.ending]: (a[r.ending] ?? 0) + 1 }), {}),
    withOrder: results.filter(r => r.orders.length).length,
    budget: { limitUsd: budget.limit, spentBeforeUsd: budget.spentBefore, spentThisRunUsd: Number(budget.spent.toFixed(4)), refusedRequests: budget.refused, unmeasured: budget.unmeasured, remainingUsd: Number(remainingUsd().toFixed(4)) } });
});
