# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 7 (analiza e feature flag-ut; konsumi javor 94%). Branch-i: `d3bd6684`.

## Objektivi
Agent Core sipas Alt 1 (05): lexim → tranzicion determinist → përgjigje; pa thirrje LLM të reja; pa heuristika
gjuhësore; parazgjedhjet e bizneseve të pandryshuara. P2 kërkon miratim.

## Ku është çfarë
- **Prodhimi (databaza):** migrimi `20261226120000_agent_core_p1.sql`, i aplikuar më 13.12 (shih më poshtë).
- **main (push-uar):** P0-0, P0-3, P0-2, migrimi + rollback, dokumentet. Kod i sigurt, pa ndryshim të hyrjes së modelit.
- **`feat/agent-core-model-facing` (push-uar, `8ee406e2`):** P0-1, P0-4, P0-5, P1-1…P1-6, infrastruktura e provës live.
  S'shkon në main pa provën live (README-p1.md). Sjellje e paverifikuar → asgjë e aktivizuar në prodhim.
- **Prodhimi (aplikacioni):** i panjohur. `vercel.json` bën deploy të main; GitHub s'ka deployments/statuse; aplikacioni
  s'e ekspozon SHA-në. Verifikimi kërkon Vercel (`! npx vercel ls` ose paneli).

## Migrimi 20261226120000 (aplikuar në prodhim)
- `businesses_agent_behavior_check`: pranon `derivedAnswers` (boolean) dhe `priceNegotiation` ('fixed' | 'ask_owner').
- `apply_agent_configuration_change` (behavior.set): pranon të dy; përndryshe identik me prodhimin.
- `record_knowledge_gap`: pranon `p_gap.more` (≤ 3 pyetje), të regjistruara në të njëjtin transaksion; pa `more`
  sjellja identike. Commit-et (`commit_process_knowledge_gap`, `finish_process_panel_chat`) s'u prekën.
- I gjeneruar nga përkufizimet reale të prodhimit (pa drift); grant-et: vetëm `service_role` (si më parë).
- Testuar në prodhim brenda një query që kthehet gjithmonë prapa: forma e vjetër, `more`, kufiri 3, pa ndërthurje,
  pranimi vetëm te e para, constraint-i. Verifikuar: 0 rreshta testi, 0 biznese të ndryshuara.
- Pajtueshmëria: aplikacioni aktual s'dërgon çelësat e rinj → sjellje e pandryshuar.
- Rollback: `rollback/apply_cfg.sql`, `rollback/record_knowledge_gap.sql` + check-u nga `20261205200000`.
- `supabase_migrations.schema_migrations` s'mbahet që nga `20261123120000` (praktikë ekzistuese; s'u regjistrua).

## Njësitë
| Njësia | Gjendja |
|---|---|
| P0-0, P0-3, P0-2 | main; testuar; build OK |
| P0-1, P0-4, P0-5 | branch; testuar; pa live |
| P1-1 asks | branch; i plotë: cikli i jetës, `approve.conditions`, mbajtja me kusht, dispozitat, `ask_uncovered`, `approved_with_open_question`, çdo pyetje pa përgjigje te pronari (`p_gap.more`); 2 teste integrimi |
| P1-2 stoku N + data | branch; testuar |
| P1-3 `derivedAnswers` | branch; cilësim + UI + prompt; DB e pranon |
| P1-4 `priceNegotiation` | branch; cilësim + UI + prompt; DB e pranon |
| P1-5, P1-6 | branch; testuar |
| Prova live | gati, pa ekzekutuar: `harness/p1.live.test.ts`, `p1-dataset.ts` (17 raste, 3 gjuhë, etiketa gold), `p1-score.ts` (kriteret), `README-p1.md` |

## Testet (branch)
- `vitest run` i plotë: 4588 kaluan, 91 të anashkaluara (live). `tsc` pa gabime në `src`. `eslint` pa gabime në
  skedarët e ndryshuar. `next build` kalon (me `.next/cache` të pastër; cache-ja e vjetër jep gabim WasmHash).
- Vlerësuesi i provës live ka testin e vet determinist.
- **Pa ekzekutuar:** asnjë test me pagesë; kontroll vizual i UI-së së cilësimeve.

## Rastet e kufirit
- Retry/replay: checkpoint-i i përsëritur s'regjistron pyetje sërish (RPC). Dështim i pjesshëm: e gjitha ose asgjë.
- Dedup: asks me `sameAs`; kërkesat te pronari me `requestId` të ofruar; dy pyetje të reja identike krijojnë dy kërkesa.
- Leximi i stokut që dështon → `unverified` (s'pohohet asgjë).
- Vetëm pyetja e parë e njofton pronarin; të tjerat listohen.

## Rreziqet
- Branch-i rrit output-in/instruksionet e modelit: kosto e pamatur. Kushti që leximi s'e gjen s'mbahet; pohimi i
  padeklaruar s'kapet.
- `priceNegotiation: ask_owner` mbështetet te modeli që ta trajtojë si pyetje pa përgjigje.

## Final Engineering Review (13.12)
- **Deploy:** i paverifikueshëm nga ky makinë. Vercel CLI është i loguar te ekipi `rental-klei` (vetëm `rental-albania`);
  projekti `agjenti` s'është aty. GitHub s'ka deployments/statuse; aplikacioni s'ekspozon SHA. Kërkon llogarinë Vercel
  të agjenti.app.
- **Timestamp-i 20261226120000:** migrimet e repo-s janë me data përpara (e fundit `20261225120000`); u zgjodh dita
  pasuese që renditja të mbetet e saktë. Data reale e aplikimit (13.12) është në koment.
- **Drift:** migrimi u gjenerua nga `pg_get_functiondef` i prodhimit, jo nga repo-ja, ndaj s'mbart drift; repo-ja dhe
  prodhimi s'u krahasuan funksion pas funksioni. `schema_migrations` ndalon te `20261123120000`.
- **Pajtueshmëria:** aplikacioni në main s'dërgon `more` as çelësat e rinj → sjellje identike. Rollback i dokumentuar.
- **Siguria:** funksionet mbeten SECURITY DEFINER, `search_path` i fiksuar, EXECUTE vetëm `service_role`. Çdo pyetje
  shtesë kalon të njëjtat kontrolle (requestId i biznesit, mesazhi i bisedës/biznesit); ndërthurja e `more` refuzohet.
  `record_knowledge_gap` s'kontrollon që biseda i përket biznesit (para-ekzistuese; e mbulon commit-i me lease).
- **Idempotenca/retry:** checkpoint-i i përsëritur kthehet para regjistrimit; gabimi në çdo pyetje kthen prapa gjithë
  commit-in. Një job i ri për të njëjtin mesazh krijon kërkesa të reja (para-ekzistuese edhe për të parën).
- **Më shumë se 4 pyetje (defekt, i rregulluar në branch):** të tepërtat shënoheshin `waiting_owner` pa kërkesë te
  pronari. Tani mbeten `open` dhe regjistrohen si `customer.knowledge_gap more_left_out`; test integrimi me 5 pyetje.
- **Dukshmëria te pronari:** listat (Vëmendja, Mësimet, veprimet proaktive) lexojnë çdo `knowledge_requests` të hapur
  të biznesit → të gjitha shihen; njoftimi push vetëm për të parën.
- **Asks/kushtet:** mbajtja lirohet vetëm kur ask-u `condition` mbyllet (dispozitë `answered`, tërheqje, zëvendësim,
  skadim me wait-in ose pas 24 h). Rileximi i produktit të ri s'mban `approve` (vetëm faktet e porosisë pranohen aty).
- **Prompt-et (kontroll statik):** leximi 20 130 → 21 555 shenja (+7%); përgjigjja në një turn me gjithë P1 27 969 →
  30 729 (+9.9%), skenari `reply.agent-core-p1` te `effective-prompts`. Output-i i modelit shton `asks`,
  `conditions`, `claims`, `dispositions` (pa matje tokenash).
- **UI:** s'u verifikua vizualisht (faqja kërkon sesion dhe databazë); build-i dhe typecheck kalojnë.

## Analiza: feature flag për integrimin në main (13.12, pa implementim)
**Përfundimi:** i realizueshëm pastër, pa dy arkitektura: e njëjta rrjedhë, me pjesë kontrate/prompt-i që ngarkohen
vetëm kur flag-u është ON. **Kërkon një migrim** (s'u bë: jashtë autorizimit të kësaj kërkese) dhe ≈ 1 sesion pune.

**Ruajtja e flag-ut (pa redeploy):** modeli ekzistues i çelësave për biznes (`reference-features.ts`,
`20261216120000_instagram_references.sql`): kolonë `businesses.agent_core_v2 boolean not null default false`, trigger
roje që lejon ndryshimin vetëm nga funksioni admin, funksion admin që regjistron ndryshimin, kartë te Bizneset → Lejet
(`feature-switches.ts`). Leximi që dështon = OFF. Rikthimi: admini e fik; efekt nga mesazhi i radhës.
Alternativa pa migrim (lista biznesesh në env) kërkon redeploy → s'plotëson kërkesën.

**Çfarë duhet të mbulojë flag-u (të gjitha ndryshimet model-facing të branch-it):**
| Ndryshimi | OFF (si main sot) | ON |
|---|---|---|
| P0-4 projeksioni i fushave | `fields: d.fields`, fjalia e vjetër te leximi | `readOnlyFields` + fjalia e re |
| P0-1 tekstet e njohurisë që mungon | `prit/njofto/pergjigja` të vjetra | variantet e reja (3 skedarë të vegjël, të përkohshëm) |
| P1-1/P1-2 `asks`, `approve.conditions`, `stock` | skema e leximit pa këto fusha (`observationZod` bazë) | `observationZod.extend(...)` si `visualRequestZod`; paragrafi i asks si pjesë prompt-i |
| P0-5 `turnOutcome`/`claims` | s'kalohen te përgjigjja | kalohen (`AGENT_ENFORCE_CLAIMS` mbetet i veçantë) |
| `today`, `stockChecks`, `openAsks` te përgjigjja | s'kalohen | kalohen |
| P1-3/P1-4 `answerPolicy` | s'kalohet; kartat e cilësimeve të fshehura | kalohet; kartat shfaqen |
| P1-5 `staff_unconfirmed` | s'shtohet | shtohet |
| P1-6 fokusi, `p_gap.more` | joaktive (pa asks) | aktive |

Logjika e serverit (`asks.ts`, `turn-outcome.ts`, mbajtja me kusht) mbetet e përbashkët; pa asks është joaktive.
**Kontrolli i pajtueshmërisë me OFF:** `effective-prompts` me OFF duhet të japë manifestin identik me main-in aktual
(hash për hash) → provë deterministe që instruksionet dhe skema e modelit s'ndryshojnë; me ON, skenarët e P1.
**Contract (më vonë):** pas provës live, ON bëhet parazgjedhje, pastaj hiqen variantet e vjetra dhe kolona.

**Për ta nisur:** miratim për migrimin e kolonës/trigger-it/funksionit admin dhe një sesion me kuotë.

## Hapi i saktë i radhës
1. Verifiko deploy-in në Vercel.
2. Kur të miratohet buxheti: ekzekuto `README-p1.md` (≈ $0.3), pastaj rifillimin e 50 realisteve me gjurmë (≈ $1.2–1.5).
3. Nëse kriteret plotësohen: rebase/merge i branch-it në main, përditëso `agent-report` me rezultatet, push.
4. P2 vetëm me miratim.

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës" (ndryshimet e modelit në `feat/agent-core-model-facing`), sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
