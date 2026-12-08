# Phase 2B pilot readiness: Zana Store

8 Dec 2026, 08:15 UTC. Read-only: code in this checkout (main 377047a2) and production `select`s. Nothing was changed, switched on, or sent to a model.
Zana Store = `f18c5462-2fbd-4052-91ec-499d71c37207`.

**Verdict: not ready.** The infrastructure is in place. The evidence gate (stage 1) is not met for any kind, and owner consent is missing.

## Gates

Gate sources:
- `proactive-intelligence-phase-2-3-architecture.md` §3.4 (lines 144–156), §13 (line 492), D5 (line 548);
- `proactive-2b-stabilization.md` §5 stage 1 (line 102), §7 and §11 (lines 174, 296–307).

| Gate | State | Evidence |
|---|---|---|
| Both 2B migrations applied, none PARTIAL | **Satisfied** | `schema-check.mjs`: `20261209120000_attention_auto_reading` and `20261209130000_attention_reading_value` show `applied` (as do the 2A and budget migrations) |
| Hourly trigger runs | **Satisfied, partly verified** | `system.cron.attention_reasoning`: 7 successes from 07 Dec 21:13 to 08 Dec 07:10. Hours 22, 02 and 05 have no event. `courier_tracking` (pg_cron, hourly) also has 6 events in the same window, so the gap may be in how events are recorded, not in the runs. The trigger is a Coolify task; there is no pg_cron `agjenti-attention-reasoning` job, so there is no duplicate. (The unused pg_cron script was removed and `vercel.json` now says hourly: commit `4a1f125d`, on this branch.) |
| 2A on for the business (precondition) | **Satisfied** | `attention_understanding = true`. Detectors: `stalled_order`, `unanswered_customer`, `waiting_lead`. |
| Per-business setting, off by default; admin-only | **Satisfied** | `attention_auto_reading = {}` for Zana; 0 of 27 businesses have it on. Changed only through `set_attention_auto_reading`. |
| Cost cap checked before the call | **Satisfied (code)** | `attention-auto-reading.ts:28-34`: scope `attention.auto` at $0.05/day, 5 readings/day, 3 per run, claim under an advisory lock (SQL harness 36/36). No overrides for Zana. |
| Holdout control arm | **Satisfied (code)** | `holdoutArm` at `attention-auto-reading.ts:42-43` matches `attention_holdout_arm`. `attention_reading_value.holdout` is empty, since nothing has been read automatically. |
| Owner consent recorded (D1, arch. line 526) | **Outstanding** | The resumption audit says no consent was recorded. Nothing found since then. |
| Stage 1: ≥ 20 non-failed owner readings per kind, over ≥ 2 businesses | **Outstanding** | All production readings are Zana's: 15 in total, all on 7 Dec. Non-failed per kind: unanswered 7, order 4, lead 2. Filiz has 0 readings, so the 2-business requirement cannot be met. |
| Readings come from owners | **Outstanding** | All 15 readings were made by the two platform admins (`5d5889d6`, `315ac42c`). Neither is one of Zana's two owners (`business_users`). Zana has 0 attention impressions, so no owner has opened the list. |
| Stage 1: ≥ 10 rated; incorrect ≤ 10%; useful ≥ 50% | **Outstanding** | `business_attention_reading_feedback`: 0 rows for any business. The rating buttons have never been used by an owner, so §11 step 4 is open. |
| Stage 1: `invalid_reading` ≤ 10% | **Outstanding** | On contract 4, 2 of the 4 production readings failed (1 `invalid_reading`, 1 `incomplete`). That is too few to judge, and §11 step 2 asks for the first 20. |
| Stage 1: the ≤ $1 live AIB run passes every critical requirement for the kind | **Partly met** | Contract 3, 33 cases: 82/83 critical. Contract 4 focused run, 8 cases: 34/35 critical. The remaining fail is `ground.upsell-declined-en` `order-open`, an order case (stabilization §9). No full contract-4 run exists. |
| §3.4/§13 measured value per kind (time to action, interval excluding 0) | **Outstanding** | 40 episodes (10 lead, 16 unanswered, 14 order), 0 resolved. `attention_reading_value`: every executed, followed and acknowledged count is 0. |
| Detector fit for `stalled_order` at Zana | **Outstanding** | All 30 Zana orders are `submitted`, so every order with a conversation stays flagged. This was flagged earlier in `proactive-intelligence-resumption.md`. Do not include this kind. |
| D5 shared budget helper | **Satisfied** | `ai_budget_reservations` is in use. Zana `attention.understand`: 15 settled, $0.0169 actual ($0.060 estimated). |

**Volume that 2B would read, Zana:**
- 192 conversations active and 1,469 messages in the last 7 days;
- 30 orders, 12 of them in the last 7 days;
- open episodes: 10 waiting leads, 10 unanswered customers, 6 stalled orders.

Even with the holdout halving this, the cap of 5/day would be used every day.

## Before activation (in order)

1. **Owner decision:** record the Zana owners' consent for automatic readings, with the date and who gave it, in the pilot docs or on the business.
2. **Owners (data collection, no code):** Zana's owners, not the admins, open Aktiviteti, use "Kupto rastin" and rate the readings. This continues until one kind has ≥ 20 non-failed and ≥ 10 rated readings.
   - Filiz needs its own owner readings too, to meet "≥ 2 businesses".
   - The owner can instead explicitly waive that requirement for a single-business pilot.
3. **Platform (read-only check):** after the first 20 contract-4 readings, confirm that `invalid_reading` is ≤ 10%. If it is higher, a code or prompt fix comes first.
4. **Owner decision plus a paid run (≤ $1):** run the full contract-4 AIB for the chosen kind. If the kind is `stalled_order`, first decide the `order-open` criterion (stabilization §10).
5. **Owner decision:** choose the kind. `unanswered_customer` or `waiting_lead` are the candidates; not `stalled_order` while Zana's orders stay `submitted`.
6. **Config (platform admin, with approval):** `set_attention_auto_reading(Zana, admin, '{<kind>}')`. Leave the Coolify task as the only trigger.
7. **Monitor after one day:**
   - Shëndeti i Agjentit (`assistant.attention_auto_reading`, `system.attention_auto_reading`);
   - `attention.auto` spend;
   - `attention_reading_value` and its holdout.
8. **Code, optional:** check why hourly cron events are missing for some hours, for both `attention_reasoning` and `courier_tracking`.

The §3.4 measured-value gate (an interval excluding zero) is unreachable at pilot volume until owners actually act on items. Stage 1 is the practical entry gate. Whether stage 1 alone is enough to start is the owner's decision.
