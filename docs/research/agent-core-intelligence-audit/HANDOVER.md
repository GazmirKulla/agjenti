# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 3 (P0 i plotë në kod; P1-1, P1-5, P1-6 të implementuara; P1-2/3/4 të pafilluara).

## Objektivi
Përmirësimi i Agent Core sipas Alt 1 (05): ndarja lexim → tranzicion determinist → përgjigje; pa thirrje LLM të reja;
pa ndryshim parazgjedhjesh; pa heuristika gjuhësore (AGENTS.md). Plani: 07. P2 kërkon miratim.

## Rregulli i publikimit
- **main:** vetëm ndryshime serveri/UI të provuara deterministikisht, që s'ndryshojnë hyrjen e modelit.
- **`feat/agent-core-model-facing`** (i push-uar): çdo ndryshim prompt-i ose kontrate modeli. S'bashkohet me main pa
  provë live të miratuar. Rebase mbi main para merge.

## Fazat
| Njësia | Gjendja | Commit |
|---|---|---|
| P0-0 instrumentimi | E përfunduar | main `52a1570e` |
| P0-3 citati me palosje | E përfunduar | main `52a1570e` |
| P0-2 UI "parazgjedhje" | E përfunduar (pa kontroll vizual në shfletues) | main `9956f5e7` |
| P0-4 fushat e serverit vetëm-për-lexim | Implementuar, pa verifikim live | branch `6b35d027` |
| P0-1 K1/K2 | Implementuar (prompt), pa verifikim live | branch `4bff55e6` |
| P0-5 `turnOutcome` + `claims[]` | Implementuar; refuzimi pas `AGENT_ENFORCE_CLAIMS=1` (i fikur); pa verifikim live | branch `7ee56994` |
| P1-1 `asks` | Implementuar: lexim, cikli i jetës (asks.ts), mbajtja e miratimit me kusht, dispozitat, `ask_uncovered`. **Mungon:** fusha e detyrueshme `conditions` te `approve` (05 §3.1b.1), `approved_with_open_question` (§3.1b.3), një `knowledge_request` për çdo ask `unknown` (mbetet `unanswered` i vetëm) | branch `a836c827` |
| P1-6 fokusi i njohurive me asks | Implementuar | branch `d8a7e822` |
| P1-5 `staffNeed` pa citat → sqarim | Implementuar | branch `bc3fa421` |
| P1-2 "mjafton për N", dritarja e dorëzimit | E pafilluar | — |
| P1-3 klasa "e derivuar" + cilësimi | Pjesërisht: dispozita `derived` ekziston; cilësimi i temave të ndaluara mungon | — |
| P1-4 politika e çmimit si cilësim | E pafilluar | — |

## Vendimet dhe arsyet
- K1 u zgjidh duke ruajtur sjelljen e qëllimshme (agjenti i përgjigjet shkurt reagimit ndaj pyetjes që pret pronarin).
- Integriteti: identifikimi i pohimeve e bën e njëjta thirrje (`claims`), validimi deterministik. Pohimi i padeklaruar
  s'zbulohet; matet live (B5).
- Kushtet: mbahen vetëm ato që leximi i gjen; pyetja pranë pranimit të qartë s'e mban pranimin (rregulli ekzistues).
- Kufiri i `asks`: 12 të hapura + 20 të mbyllura pa tekst; skadim me wait-in ose pas 24 h.
- Parazgjedhja `wait` dhe shënimi "u simulua" s'u ndryshuan (pa miratim).

## Testet
- main: `vitest src/lib/orchestration src/lib/conversations src/lib/tracking` 1005 kaluan; `src/lib/agents` +
  `src/components/agents` 151 kaluan.
- branch: të njëjtat suita 1019 kaluan, 58 të anashkaluara (live). Të reja: `asks.test.ts` (8), `turn-outcome.test.ts`
  (3), `respond.test.ts` (+4), `observation.test.ts` (+1). Snapshot-et e skemës së leximit dhe të prompt-eve u
  përditësuan qëllimisht.
- `tsc --noEmit`: pa gabime në `src` (vetëm `.next/types` të vjetra). `eslint` pa gabime në skedarët e prekur.
- **Pa ekzekutuar:** asnjë test live/me pagesë; `next build`; kontroll vizual i P0-2; test integrimi i
  `processConversation` me asks (logjika e mbuluar me teste njësie + typecheck).

## Rreziqet
- Branch-i rrit output-in e modelit (asks, claims, dispositions) dhe instruksionet (~3 paragrafë): kosto/latencë e
  pamatur. Modeli mund të mos i mbushë mirë fushat e reja; asnjë përmirësim inteligjence s'është matur.
- `holdConditionalApprovals` varet nga `waitId` i saktë te ask-u; pa të, miratimi s'mbahet (sjellja e sotme).
- `ask_uncovered` mat vetëm asks që gjeti modeli (06 §2: s'është `gold_ask_coverage`).
- `agent-report/capabilities.ts` s'përshkruan ende aftësitë e branch-it; përditësoje në merge.
- Heuristika gjuhësore: asnjë e shtuar (vetëm palosje formati te `quotes`, id-të e server-it).

## Git dhe deploy
- main (push-uar): `b76db367`, `52a1570e`, `095fc383`, `9956f5e7`, + ky handover.
- Deploy: `vercel.json` e aktivizon për main; **pa evidencë** (GitHub s'ka statuse/deployments). Kontrollo Vercel.
- Branch `feat/agent-core-model-facing` (push-uar, s'është në main): 6 commit-e mbi main.
- Usage Guard lokal: `~/.claude-usage-guard/check.sh` (jashtë repo-s), status line në të dy llogaritë.

## Hapi i saktë i radhës
1. Kontrollo deploy-in në Vercel dhe `~/.claude-usage-guard/check.sh`.
2. Në `feat/agent-core-model-facing`: P1-2 — lexim deterministik `stock_sufficient(productId, n)` (pa zbuluar numrin kur
   `display: availability`) dhe `delivery_window`, të llogaritura para përgjigjes për asks `info` me `refersTo`
   produkt/metodë; teste deterministe.
3. Plotëso P1-1: `conditions` e detyrueshme te `approve`; një `knowledge_request` për çdo ask `unknown`.
4. Para merge: provë live e miratuar (06 §5, rifillimi i 50 realisteve me gjurmë, B1/B4/B5).

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës" (ndryshimet e modelit në `feat/agent-core-model-facing`), sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
