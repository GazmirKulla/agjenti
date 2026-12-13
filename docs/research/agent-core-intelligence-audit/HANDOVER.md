# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 4 (P0 dhe P1 sa lejohet pa migrim; konsumi javor 91%).

## Objektivi
Përmirësimi i Agent Core sipas Alt 1 (05): ndarja lexim → tranzicion determinist → përgjigje; pa thirrje LLM të reja;
pa ndryshim parazgjedhjesh; pa heuristika gjuhësore (AGENTS.md). Plani: 07. P2 kërkon miratim.

## Rregulli i publikimit
- **main:** ndryshime serveri/UI të provuara deterministikisht, pa ndryshim në hyrjen e modelit.
- **`feat/agent-core-model-facing`** (push-uar): çdo ndryshim prompt-i/kontrate modeli. Merge në main vetëm pas provës
  live të miratuar. Historia: rebase mbi main + një merge `-s ours` i push-it të vjetër (force-push u bllokua).

## Gjendja sipas njësisë
| Njësia | Gjendja | Ku |
|---|---|---|
| P0-0 instrumentimi + `answer_dropped` | E përfunduar, e testuar | main `52a1570e` |
| P0-3 citati me palosje | E përfunduar, e testuar | main `52a1570e` |
| P0-2 UI parazgjedhja | E përfunduar; build OK; pa kontroll vizual | main `9956f5e7` |
| P0-4 fushat e serverit vetëm-për-lexim | E implementuar + testuar; pa live | branch |
| P0-1 K1/K2 | E implementuar + testuar; pa live | branch |
| P0-5 `turnOutcome` + `claims[]` (`AGENT_ENFORCE_CLAIMS`, i fikur) | E implementuar + testuar; pa live | branch |
| P1-1 `asks` | E implementuar: cikli i jetës, `conditions` te `approve`, mbajtja e miratimit me kusht, dispozitat (edhe për asks të turneve të mëparshme), `ask_uncovered`, `approved_with_open_question`; **test integrimi** nëpër `processConversation`. **Bllokuar:** një `knowledge_request` për çdo ask `unknown` (RPC-ja e commit-it pranon një `p_gap`: kërkon migrim) | branch |
| P1-2 "a keni N?" + data e biznesit | E implementuar + testuar; pa live | branch |
| P1-5 `staffNeed` → sqarim | E implementuar + testuar; pa live | branch |
| P1-6 fokusi i njohurive me asks | E implementuar + testuar; pa live | branch |
| P1-3 cilësimi i derivimit | **Bllokuar nga migrimi:** `agent_behavior` ka check constraint me çelësat e lejuar (`20261205200000_name_from_channel.sql`). Dispozita `derived` + "estimate" në prompt ekzistojnë | branch (pjesa e prompt-it) |
| P1-4 politika e çmimit | **Bllokuar nga migrimi** (e njëjta arsye); e pafilluar | — |

## Vendimet dhe arsyet
- K1: ruhet sjellja e qëllimshme (agjenti i përgjigjet shkurt reagimit ndaj pyetjes që pret pronarin).
- Integriteti: pohimet i deklaron e njëjta thirrje; validimi deterministik. Pohimi i padeklaruar s'kapet (B5 live).
- Kushtet: mbahen kur leximi i gjen (ask `condition` me wait, ose `approve.conditions` i cituar). Kushti i pagjetur s'mbahet.
- `approve.conditions` është i detyrueshëm në skemën e modelit, tolerant në parse (leximet e vjetra = pa kusht).
- Stoku: përgjigje "mjafton/s'mjafton/s'numërohet" pa numrin; maks. 3 kontrolle për turn.

## Testet
- Branch, suita e plotë `vitest run`: 4583 kaluan, 91 të anashkaluara; e vetmja dështim (gjatësia e `njofto.md`) u
  rregullua (`src/lib/ai/prompts` + snapshot-et kaluan pas rregullimit).
- Të reja: `asks.test.ts`, `turn-outcome.test.ts`, `respond.test.ts` (+5), `observation.test.ts` (+1),
  `stock.test.ts` (+2), `conversation.test.ts` (+1 integrim: kushti mban miratimin përmes një "ok" të mëvonshëm dhe
  lirohet pasi përgjigjja e zgjidh). Ky test gjeti dhe rregulloi një defekt real (dispozitat s'mbyllnin asks të vjetra).
- `tsc` pa gabime në `src`; `eslint` pa gabime në skedarët e prekur.
- main: `next build` kalon (provimi i parë dështoi te hash-i WASM i webpack-ut; kaloi pas fshirjes së `.next/cache`).
- **Pa ekzekutuar:** asnjë test live/me pagesë; kontroll vizual i P0-2.

## Rreziqet
- Branch-i rrit output-in dhe instruksionet e modelit (asks, conditions, claims, dispositions, stock): kosto/latencë e
  pamatur. Asnjë përmirësim inteligjence s'është matur.
- `ask_uncovered` mat vetëm asks që gjeti modeli (jo `gold_ask_coverage`).
- Lockfile i tepërt `/Users/miqail/package-lock.json` bën që Next të zgjedhë rrënjë të gabuar (paralajmërim build-i).

## Git dhe deploy
- main (push-uar): `b76db367`, `52a1570e`, `095fc383`, `9956f5e7`, `cef0f3f6`, + ky handover.
- Deploy: `vercel.json` e aktivizon për main; **pa evidencë** (GitHub pa statuse/deployments; header-at e prodhimit s'tregojnë commit). Kontrollo Vercel.
- Branch `feat/agent-core-model-facing`: push-uar, jo në main.
- Usage Guard: `~/.claude-usage-guard/check.sh` (pragjet 93/95/97/98/99, max i javës dhe 5-orëshit).

## Hapi i saktë i radhës
1. Kontrollo deploy-in te Vercel.
2. Vendim i pronarit: migrimi për `agent_behavior` (çelësat e P1-3 `derivedAnswers` dhe P1-4 politika e çmimit) dhe për
   RPC-në që pranon disa `p_gap` (një kërkesë te pronari për çdo ask `unknown`).
3. Provë live e miratuar e branch-it (06 §5: rifillimi i 50 realisteve me gjurmë; B1, B4, B5), pastaj merge në main
   (rebase mbi main; përditëso `agent-report` sipas rezultateve).
4. P2 vetëm me miratim.

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës" (ndryshimet e modelit në `feat/agent-core-model-facing`), sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
