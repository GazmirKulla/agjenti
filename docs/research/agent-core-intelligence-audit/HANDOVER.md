# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 5 (P0 dhe P1 të implementuara; migrimi P1 i aplikuar; konsumi javor 92%).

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
