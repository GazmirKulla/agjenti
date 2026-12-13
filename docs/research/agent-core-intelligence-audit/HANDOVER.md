# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 2 (implementimi i P0 nisi; i autorizuar nga pronari, P0 + P1, pa P2).

## Objektivi
Përmirësimi i Agent Core sipas Alt 1 (05): ruhet ndarja lexim → tranzicion determinist → përgjigje; pa thirrje LLM të
reja; pa ndryshim parazgjedhjesh; pa heuristika gjuhësore (AGENTS.md). Plani: 07 §1.

## Rregulli i publikimit (vendim i këtij sesioni)
- **Main:** vetëm ndryshime serveri të provuara me teste deterministe, që s'ndryshojnë hyrjen e modelit.
- **`feat/agent-core-model-facing`:** çdo ndryshim prompt-i ose i hyrjes së modelit. Mbetet jashtë main derisa të
  verifikohet me modelin real (provë live e miratuar). S'ka mekanizëm flag-u për prompt-et; branch-i është izolimi.

## Fazat
| Njësia | Gjendja | Ku |
|---|---|---|
| P0-0 instrumentimi | **E përfunduar**: harness-i ruan për çdo turn leximin, `trace`, diagnostikën e përgjigjes (raw/validated/composed), `knowledgeGap`, `escalation`, ngjarjet, koston; ngjarja `customer.reply: answer_dropped`; raporti i aftësive u ul. *Pa fixture runner të veçantë*: testet përdorin mock-un ekzistues të `respond.test.ts`/`conversation.test.ts`. | main `52a1570e` |
| P0-3 citati me palosje | **E përfunduar** (`quotes()` te `respond.ts`) | main `52a1570e` |
| P0-4 fushat e serverit vetëm-për-lexim | **E implementuar, e paverifikuar me modelin** | `feat/agent-core-model-facing` `4c9384e4` |
| P0-1 K1/K2 | **Pjesa e prompt-it e implementuar, e paverifikuar**. Pjesa e serverit: `empty_process_reply` + ri-kompozimi ekzistojnë tashmë (`knowledge-gap.ts`), ndaj s'u shtua `mustSay` | `feat/agent-core-model-facing` `b95a0d55` |
| P0-5 integriteti (`turnOutcome` + `claims[]`) | **E pafilluar** | — |
| P0-2 UI "Parazgjedhje" | **E pafilluar** | — |
| P1 | **E pafilluar** | — |

## Vendimet dhe arsyet
- K1 u zgjidh duke ruajtur sjelljen ekzistuese të qëllimshme (raporti: "Batuta dhe reagime pas një pyetjeje që pret
  pronarin": agjenti i përgjigjet vetë mesazhit). Përjashtimi u shkrua te `pergjigja.md`; `wait` s'ndryshon.
- `kaloje-stafit.md` e mban "owner chose": `handoff` s'është kurrë parazgjedhje, pra është zgjedhje reale.
- Parazgjedhja `wait` s'u ndryshua (s'ka miratim). Shënimi "u simulua" nga serveri (P0-5.3) s'ka miratim: s'u bë.

## Skedarët e ndryshuar
- main: `orchestration/respond.ts`, `respond.test.ts`, `conversation.ts`, `transition.ts` (eksport `quotes`),
  `tracking/capabilities.ts`, `agent-report/capabilities.ts`, harness `agent.ts` + `realistic.live.test.ts`,
  dokumentet e auditit, `runs/realistic/` + ledger.
- branch: `orchestration/observation.ts` + test, `kuptimi-i-mesazhit.md`, `pjeset/njohuria-qe-mungon/{prit,njofto,pergjigja}.md`,
  snapshot-et `effective-prompts`.

## Testet
- `vitest run src/lib/orchestration src/lib/conversations src/lib/tracking`: 1005 kaluan (main); në branch 965/1023
  për orchestration+conversations, 58 të anashkaluara (live). `src/lib/agent-report`: 4 kaluan.
- `tsc --noEmit`: asnjë gabim në `src`; vetëm gabime të vjetra te `.next/types` (rrugë të fshira, para kësaj pune).
- `eslint` në skedarët e prekur: 0 gabime, 1 paralajmërim i vjetër.
- Harness-i ngarkohet në mënyrë të anashkaluar (pa çelës API). **Asnjë test live/me pagesë.**
- Pa ekzekutuar: `next build` (s'ka ndryshim në UI/routes).

## Rreziqet
- P0-3 pranon më shumë përgjigje informative (palosja). Rrezik i ulët: e njëjta rregull si për faktet.
- Branch-i model-facing: efekti te modeli real i panjohur; asnjë përmirësim inteligjence s'është matur.
- Kërkimi për heuristika gjuhësore: ndryshimet shtojnë vetëm palosje formati (`quotes`); asnjë listë frazash.
- `docs/aib/.../raporte/barriera-bisedat.html`, `barriera-vleresimi.html` mbeten të pa-commit-uara (s'janë të kësaj pune).

## Git dhe deploy
- main: `b76db367` (dokumentet), `52a1570e` (P0-0/P0-3), pastaj commit-i i këtij handover-i; të gjitha të push-uara.
- Deploy: `vercel.json` aktivizon deploy për main. **Nuk ka evidencë**: GitHub s'ka statuse/deployments për këto
  commit-e (as për `e0df2225`; deployment-i i fundit i raportuar është 21.11). Kontrollo panelin e Vercel.
- Branch-e: `feat/agent-core-p0` (= main, mund të fshihet), `feat/agent-core-model-facing` (P0-4, P0-1; i pa-push-uar).

## Hapi i saktë i radhës
1. Pronari kontrollon `/usage` dhe deploy-in te Vercel.
2. Nga `main`, branch i ri: **P0-5 pjesa e serverit** — `turnOutcome` (diff para/pas `transitionCustomer` + receipt-et,
   `unapplied` për `correction_requires_new_instance`) te `conversation.ts`, i dhënë përgjigjes si të dhënë. Kontrata
   `claims[]` + validimi pas flag-u të fikur te `reply-contract.ts`/`respond.ts`. Hyrja e re e modelit → në branch-in
   model-facing; ngjarja `claim_unsupported` mund të shkojë në main vetëm nëse s'ndryshon hyrjen e modelit.
3. P0-2 (UI, në main). Pastaj P1-1 `asks` sipas 05 §3.1a/§3.1b (hyrje modeli → branch model-facing).
4. Para merge të branch-it model-facing: provë live e miratuar (rifillimi i 50 realisteve me gjurmë, 06 §5).

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës", sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
