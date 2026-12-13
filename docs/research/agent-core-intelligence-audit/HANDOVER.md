# HANDOVER — Agent Core: përmirësimi inkremental (Alt 1)

Përditësuar: 2026-12-13, checkpoint 1 (rishikimi i roadmap-it). Përditësohet pas çdo checkpoint.

## Objektivi
Përmirësimi i Agent Core sipas Alt 1 (05): ruhet ndarja lexim → tranzicion determinist → përgjigje; pa thirrje LLM të
reja; pa ndryshim parazgjedhjesh të produktit pa miratim; pa heuristika gjuhësore (AGENTS.md).

## Gjendja aktuale
- Auditi (00–07) i përfunduar nga sesioni i mëparshëm; ky sesion **rishikoi roadmap-in** sipas 12 pikave të pronarit.
- **Asnjë ndryshim kodi, databaze, konfigurimi; asnjë thirrje LLM; asnjë commit/push/deploy.**
- Implementimi **nuk është miratuar ende**. Plani P0 pret miratimin.

## Fazat
- **Të përfunduara:** auditi; rishikimi i roadmap-it (07 i rishkruar; korrigjime te 00, 02, 04; zgjerime te 05, 06).
- **Pjesërisht:** asnjë.
- **Të pafilluara:** P0-0, P0-1, P0-3, P0-4, P0-5, P0-2 (rendi), P1–P3; faza live (kërkon miratim buxheti).

## Vendimet dhe arsyet
- Alt 1, i miratuar në parim nga pronari.
- Instrumentimi (P0-0) para çdo ndryshimi sjelljeje: zëvendëson replay-t E1–E3 të pamiratuara.
- P0-1 s'varet nga `asks`; ruan `wait` = heshtje (sjellja e konfiguruar). Ulja reale e heshtjeve te Barriera kërkon
  vendim produkti për parazgjedhjen — **i hapur, i pronarit**.
- Integriteti i ekzekutimit → P0-5, determinist (`turnOutcome` + `claims[]` me referenca, pas flag-u joaktiv). Kufizim:
  pohimet e padeklaruara s'zbulohen pa interpretim gjuhe; matet live (B5).
- Siguria e kushteve s'mbështetet te `asks` (05 §3.1b).
- `ask_coverage` kundrejt kërkesave të etiketuara (06 §2).

## Skedarët e ndryshuar (të gjithë të pa-commit-uar, `??`)
`docs/research/agent-core-intelligence-audit/`: 00, 02, 04 (korrigjime 22/23/25, buxheti), 05 (§3.1a, §3.1b, §3.2,
§3.3), 06 (§2 metrikat, §5 buxheti), 07 (i rishkruar; origjinali u kopjua vetëm në scratchpad të sesionit, jo i
qëndrueshëm), HANDOVER.md (i ri).

## Testet
- Ekzekutuar në këtë sesion: asnjë (vetëm dokumente). Nga auditi: 963 teste kaluan te `orchestration` + `conversations`.
- Pa ekzekutuar: çdo test live (i ndaluar); typecheck (s'ka ndryshim kodi).

## Problemet dhe rreziqet e njohura
- Fixtures për P0 do të jenë output-e modeli **sintetike** (transkriptet s'ruajtën `raw`); provojnë serverin, jo modelin.
- `docs/aib/.../harness/realistic.live.test.ts` dhe `runs/realistic/` janë të pa-commit-uar në repo; P0-0 i prek —
  vendos nëse commit-ohen para P0-0.
- P0-5 pika 3 (shënimi "u simulua" nga serveri) prek pamjen e Testimit të Agjentit: kërkon miratim.
- Vlerësimet te `src/lib/agent-report/capabilities.ts` janë ende tepër optimiste (ulen te P0-0).

## Git
- Branch: `feat/assistant-action-foundation`, HEAD `e0df2225`. Asnjë commit i ri. Merge/push/deploy: asnjë.

## Hapi i saktë i radhës
1. Pronari miraton (ose ndryshon) planin P0 te 07 §1 dhe dy vendimet e hapura (shënimi "u simulua"; commit i harness-it).
2. Krijo branch `feat/agent-core-p0` nga `main`; commit-o dokumentet e auditit si commit i parë (nëse miratohet).
3. Zbato **vetëm P0-0**, teste lokale + `tsc`, checkpoint, përditëso këtë skedar, kërko kontrollin e `/usage`.

## Prompt për sesionin e radhës
> Lexo `docs/research/agent-core-intelligence-audit/HANDOVER.md` dhe `07-implementation-roadmap.md` §1 (mos përsërit
> auditin). Zbato vetëm njësinë e radhës të shënuar te "Hapi i saktë i radhës", sipas AGENTS.md dhe Safe Checkpoint
> Protocol: pa thirrje LLM me pagesë, pa ndryshime prodhimi, pa ndryshim parazgjedhjesh. Pas njësisë: teste lokale të
> prekura + typecheck, `git diff`/`git status`, commit checkpoint në branch të veçantë, përditëso HANDOVER.md, dhe më
> kërko të kontrolloj `/usage` para njësisë tjetër.
