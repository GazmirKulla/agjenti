# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 8 — **P0 dhe P1 të integruara në main** (`e6df42c1`); konsumi javor 95%.

## Gjendja
- **main = `e6df42c1`** (push-uar): gjithë P0/P1, pa feature flag (vendim i pronarit). `feat/agent-core-model-facing`
  është i njëjti commit.
- **Databaza:** migrimi `20261226120000` i aplikuar (shih më poshtë); kodi në main e përdor.
- **Deploy:** i paverifikuar. Vercel CLI në këtë makinë është te ekipi `rental-klei` (vetëm `rental-albania`);
  projekti agjenti.app s'është aty. `vercel.json` bën deploy të main; kontrolloje te llogaria e saktë.

## Prova live (13.12, miratuar ≤ $0.30)
- 17 raste (sq/en/it), etiketa gold (`harness/p1-dataset.ts`), vlerësuesi `p1-score.ts`; rezultatet te `runs/p1/`
  (`summary-full-run1.json` = ekzekutimi i plotë; `summary.json` = përsëritja e B5; `run1/` = B5 para korrigjimit).
- Rezultatet: gold_ask_recall **0.938** ✓ · gold_ask_coverage **0.906** ✓ · condition_respected **1** ✓ ·
  unsupported_claim_rate **0.333 → 0** ✓ (pas korrigjimit, B5 i përsëritur) · stock_correct **0.5** ✗.
- Kosto e matur (vetëm thirrjet e leximit dhe përgjigjes): $0.211 + $0.067 = **$0.278**; 88 thirrje; 1.18M tokena
  hyrje, 0 të ruajtur në cache, 34.5k dalje. Latenca për turn: p50 11.7 s, p95 16.2 s, max 19.3 s (n=38).
- Defekt i gjetur dhe i korrigjuar: `turnOutcome` s'mbante statusin e një procesi të nisur dhe të kaluar te stafi
  në të njëjtin turn → pohimi i saktë "do të të shkruajnë" dilte i pambështetur (B5-1).
- Defekt i harness-it, i korrigjuar pa ripërsëritje: `p1.live.test.ts` s'thërriste `useBusinessModel()` → modeli i
  parazgjedhur i platformës dhe pa rojën e buxhetit; thirrjet e renditjes së njohurive s'u numëruan në kosto.
- Mangësia e mbetur (jo kritike): B2-1 "A keni 3 copë?" pa emër produkti në mesazhin e parë → renditja e kontekstit
  s'jep produkt, leximi s'mund të kërkojë stokun, pyetja pret pronarin (heshtje me `wait`).
- Vëzhgim: 0 tokena të ruajtur në cache në gjithë provën → kosto më e lartë se e nevojshme (P2-4).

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
1. Verifiko deploy-in e `e6df42c1` te llogaria Vercel e agjenti.app.
2. Monitoro te Platform Admin → Shëndeti i Agjentit: `claim_unsupported`, `ask_uncovered`, `condition_held`,
   `more_left_out`, `approved_with_open_question`, `answer_dropped`.
3. Me miratim: 50 bisedat realiste me gjurmë (`realistic.live.test.ts`, ≈ $1.2–1.5) dhe pass^3 për rastet kritike.
4. P2 vetëm me miratim (renditja e produktit për pyetjet pa emër, prompt caching).

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës" (ndryshimet e modelit në `feat/agent-core-model-facing`), sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
