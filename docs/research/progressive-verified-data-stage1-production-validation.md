# Progressive Verified Data, Stage 1: production validation checkpoint

**Updated 2026-12-17, 01:30 UTC.** Production runs `c70e8be2` (Coolify, webhook deploy Success about 01:10 UTC; restart for the
switch 01:18:50 UTC, build skipped, same image).

| Switch | Value | Since |
|---|---|---|
| `ASSISTANT_STREAM` (status streaming) | unchanged | as before |
| `ASSISTANT_STREAM_DATA` | **`admins`** (runtime only, not available during build) | 2026-12-17 01:18:50 UTC, by the owner's decision |

Rollback: set `ASSISTANT_STREAM_DATA=off` in Coolify and Restart (no build). Stored sections stay valid blocks.

## 1. Gate status

| Gate | Status |
|---|---|
| G0 local | **passed** on integrated `main` (full suite 625 files / 5,041 tests, tsc, eslint 0 errors, `next build`, streaming runtime harness 3/3) |
| G1 local walkthrough | **not run.** The owner chose to go to an admin-only production smoke test instead. Its browser checks move to G2 (§4) |
| G2 production, `admins` | **partly passed.** The five-turn smoke test is accepted as successful (§2–§3). The items in §4 are still open, so G2 is **not** fully passed |
| G3 `on` | not started |

## 2. Five-turn smoke test (Zana Store, platform admin, 01:20–01:24 UTC)

The owner sent five questions. No model call was made by Claude. Every turn streamed and completed.

### 2.1 What each time means

- **Server enqueue time** (`data.firstEnqueuedMs` in `[assistant.timing]`, and the `durationMs` of the
  `assistant.read_data` `streamed` event): the moment the server handed the first verified-data event to the
  response stream, measured from the handler's start. This is what was measured.
- **Browser delivery** (the moment the bytes arrive in the browser) and **rendering** (the moment the cards appear):
  **not measured.** No DevTools snippet or EventStream recording was taken. They are at least the enqueue time plus
  network and proxy (Traefik) buffering, plus validation and React rendering in the panel.
- So the numbers below are an upper bound on the gain the owner can perceive, not a measurement of it.

### 2.2 Results (server side)

| Request | Question (summary) | First status (ms) | First data enqueued (ms) | Total (ms) | Enqueue before the answer (ms) | Share of total |
|---|---|---|---|---|---|---|
| `d82a9b7a` | count, value and top products this month | 105 | 4,234 | 15,719 | 11,485 | 26.9% |
| `866aa95b` | value by currency | 93 | 4,509 | 8,861 | 4,352 | 50.9% |
| `2741ac3d` | this month vs last month | 108 | 4,751 | 17,921 | 13,170 | 26.5% |
| `b0a15e74` | what to do this week | 87 | 7,510 | 26,459 | 18,949 | 28.4% |
| `90b794a6` | full analysis of the month | 81 | 5,624 | 20,016 | 14,392 | 28.1% |

Medians: first data enqueued 4,751 ms; total 17,921 ms. In the median turn the first verified data was handed to the
stream about 13 s before the answer.

### 2.3 Model calls and tokens (from `[assistant.timing]` and `[assistant.planning]`)

| Request | Planner calls | All model calls | Repairs | Input tokens | Cached | Output | Reasoning |
|---|---|---|---|---|---|---|---|
| `d82a9b7a` | 4 | 5 | 0 | 97,511 | 0 | 1,098 | 454 |
| `866aa95b` | 2 | 3 | 0 | 48,372 | 9,799 | 537 | 247 |
| `2741ac3d` | 4 | 5 | 1 | 99,688 | 19,934 | 1,427 | 881 |
| `b0a15e74` | 4 | 5 | 0 | 104,506 | 19,934 | 2,404 | 1,406 |
| `90b794a6` | 5 | 6 | 2 | 132,882 | 20,531 | 1,555 | 799 |

Total input 482,959 tokens, of which 70,198 cached (14.5%). No model call failed.
Stage 1 adds no model call and no model input by construction (integration test: identical model inputs off and on).
This was **not** compared live against switch-off turns (§4).

### 2.4 Live units, dispositions and persistence

| Request | Units built / enqueued / invalid / dropped | Bound | Sectioned | Not retained | Section bytes | Stored blocks |
|---|---|---|---|---|---|---|
| `d82a9b7a` | 3 / 3 / 0 / 0 | 3 | 0 | 0 | 0 | rich_text, surface, Burimet |
| `866aa95b` | 1 / 1 / 0 / 0 | 1 | 0 | 0 | 0 | rich_text, surface, Burimet |
| `2741ac3d` | 2 / 2 / 0 / 0 | 1 | 1 | 0 | 701 | rich_text, Vlerat sipas monedhës, Burimet, read_data |
| `b0a15e74` | 1 / 1 / 0 / 0 | 0 | 1 | 0 | 701 | rich_text, Burimet, read_data |
| `90b794a6` | 2 / 2 / 0 / 0 | 2 | 0 | 0 | 0 | surface, Burimet |

- The two stored sections are closed, headed "Të dhëna shtesë të lexuara", hold one analytics dataset (the order
  count) owned by Zana, and are not in the stored message text.
- **Review F1 holds in production** (`2741ac3d`): "Vlerat sipas monedhës" shows ALL 147 850 and EUR 363 (the
  presentation was declined), the `orders.value` reading is `bound`, and the section holds only the order count.

### 2.5 Billing

Five assistant rows for five request ids, each `billing = charged`. Zana's `business_usage.used` went from 412 to 417.

### 2.6 Logs

No error in the container log. Every stream ended `completed`. The baseline before the switch (whole log of the
`c70e8be2` container before the restart, 6 lines) contained only startup and one courier cron line.

## 3. Preserved telemetry

The container log is lost at the next restart or deploy. The Stage 1 lines are kept here verbatim (codes and numbers only).

```
[assistant.timing] {"business":"f18c5462-2fbd-4052-91ec-499d71c37207","request":"d82a9b7a-686c-4da7-a21d-9ce97d0370d8","mode":"plan","status":200,"totalMs":15718.8,"otherMs":84.8,"phases":{"auth":{"ms":42.2,"n":2},"profile":{"ms":7.2,"n":1},"body":{"ms":0.4,"n":1},"allowance":{"ms":6.4,"n":1},"switches":{"ms":5.5,"n":1},"materials":{"ms":0.2,"n":1},"begin":{"ms":23.1,"n":1},"context":{"ms":73.9,"n":2},"planner_model":{"ms":13925.4,"n":4},"reader":{"ms":380.1,"n":3},"title":{"ms":1086.4,"n":1},"persist":{"ms":66.5,"n":1},"billing":{"ms":16.7,"n":1}},"modelPhases":{"started":5,"failed":0},"planner":{"started":4,"completed":4,"usageUnknown":0,"repairs":0,"tokens":{"input":97511,"output":1098,"cached":0,"reasoning":454}},"stream":"completed","firstStatusMs":105,"data":{"attempted":3,"invalid":0,"enqueued":3,"dropped":0,"firstEnqueuedMs":4234,"collected":3}}
[assistant.timing] {"business":"f18c5462-2fbd-4052-91ec-499d71c37207","request":"866aa95b-7981-4528-9a50-dc5c5b780da8","mode":"plan","status":200,"totalMs":8860.5,"otherMs":44.5,"phases":{"auth":{"ms":44.2,"n":2},"profile":{"ms":6.9,"n":1},"body":{"ms":0.5,"n":1},"allowance":{"ms":3.8,"n":1},"switches":{"ms":3.3,"n":1},"materials":{"ms":0,"n":1},"begin":{"ms":21.9,"n":1},"relation":{"ms":2309,"n":1},"prior_plan":{"ms":0.8,"n":1},"context":{"ms":74.6,"n":2},"planner_model":{"ms":6141.8,"n":2},"reader":{"ms":169.6,"n":1},"persist":{"ms":32.6,"n":1},"billing":{"ms":6.9,"n":1}},"modelPhases":{"started":3,"failed":0},"planner":{"started":2,"completed":2,"usageUnknown":0,"repairs":0,"tokens":{"input":48372,"output":537,"cached":9799,"reasoning":247}},"stream":"completed","firstStatusMs":93,"data":{"attempted":1,"invalid":0,"enqueued":1,"dropped":0,"firstEnqueuedMs":4509,"collected":1}}
[assistant.timing] {"business":"f18c5462-2fbd-4052-91ec-499d71c37207","request":"2741ac3d-ec6f-4462-9e80-c8b8ee0aeb6f","mode":"plan","status":200,"totalMs":17920.8,"otherMs":36.1,"phases":{"auth":{"ms":42.5,"n":2},"profile":{"ms":6.6,"n":1},"body":{"ms":0.2,"n":1},"allowance":{"ms":4.7,"n":1},"switches":{"ms":4.2,"n":1},"materials":{"ms":0,"n":1},"begin":{"ms":38.2,"n":1},"relation":{"ms":1390.3,"n":1},"context":{"ms":71.7,"n":2},"planner_model":{"ms":16034.8,"n":4},"reader":{"ms":250.6,"n":2},"persist":{"ms":32.1,"n":1},"billing":{"ms":8.8,"n":1}},"modelPhases":{"started":5,"failed":0},"planner":{"started":4,"completed":4,"usageUnknown":0,"repairs":0,"tokens":{"input":99688,"output":1427,"cached":19934,"reasoning":881}},"stream":"completed","firstStatusMs":108,"data":{"attempted":2,"invalid":0,"enqueued":2,"dropped":0,"firstEnqueuedMs":4751,"collected":2}}
[assistant.timing] {"business":"f18c5462-2fbd-4052-91ec-499d71c37207","request":"b0a15e74-b2bb-4d58-9309-a27dada0f411","mode":"plan","status":200,"totalMs":26458.9,"otherMs":40.2,"phases":{"auth":{"ms":41.9,"n":2},"profile":{"ms":7.3,"n":1},"body":{"ms":0.3,"n":1},"allowance":{"ms":4.6,"n":1},"switches":{"ms":3,"n":1},"materials":{"ms":0,"n":1},"begin":{"ms":16.2,"n":1},"relation":{"ms":1744.1,"n":1},"prior_plan":{"ms":0.6,"n":1},"context":{"ms":75.1,"n":2},"planner_model":{"ms":23854.1,"n":4},"reader":{"ms":636.7,"n":3},"persist":{"ms":28,"n":1},"billing":{"ms":6.8,"n":1}},"modelPhases":{"started":5,"failed":0},"planner":{"started":4,"completed":4,"usageUnknown":0,"repairs":0,"tokens":{"input":104506,"output":2404,"cached":19934,"reasoning":1406}},"stream":"completed","firstStatusMs":87,"data":{"attempted":1,"invalid":0,"enqueued":1,"dropped":0,"firstEnqueuedMs":7510,"collected":1}}
[assistant.timing] {"business":"f18c5462-2fbd-4052-91ec-499d71c37207","request":"90b794a6-8a4e-4d36-84b6-9d75525dd2fa","mode":"plan","status":200,"totalMs":20016.2,"otherMs":51.1,"phases":{"auth":{"ms":43.5,"n":2},"profile":{"ms":4.7,"n":1},"body":{"ms":0.2,"n":1},"allowance":{"ms":3.2,"n":1},"switches":{"ms":2.8,"n":1},"materials":{"ms":0,"n":1},"begin":{"ms":15.7,"n":1},"relation":{"ms":1347.4,"n":1},"context":{"ms":64.8,"n":2},"planner_model":{"ms":18192.9,"n":5},"reader":{"ms":229.8,"n":2},"persist":{"ms":53.8,"n":1},"billing":{"ms":6.4,"n":1}},"modelPhases":{"started":6,"failed":0},"planner":{"started":5,"completed":5,"usageUnknown":0,"repairs":0,"tokens":{"input":132882,"output":1555,"cached":20531,"reasoning":799}},"stream":"completed","firstStatusMs":81,"data":{"attempted":2,"invalid":0,"enqueued":2,"dropped":0,"firstEnqueuedMs":5624,"collected":2}}
```

`[assistant.planning]`, extract (the full lines were read in the Coolify viewer):

| Request | `ms` | `modelStarted` | Proposal repairs | Searches | Reader events | Presentation |
|---|---|---|---|---|---|---|
| `d82a9b7a` | 14,364 | 4 | 0 | analytics ×3 | 3 reads | offered 4, composed |
| `866aa95b` | 6,342 | 2 | 0 | analytics | 1 read | offered 2, composed |
| `2741ac3d` | 16,307 | 4 | 1 | analytics ×2 | 2 reads, 1 repeated | offered 3, declined |
| `b0a15e74` | 24,515 | 4 | 0 | analytics, follow_up, discovery | 3 reads | offered 4, declined |
| `90b794a6` | 18,460 | 5 | 2 | analytics ×2 (+2 refused) | 2 reads, 2 `invalid` `contract:group_by` | offered 2, composed |

`capability_events` (persisted, survive redeploys): `assistant.read_data` `streamed` reasons
`att:3:inv:0:enq:3:drop:0:b:3:s:0:nr:0:completed`, `att:1:…:b:1:s:0:nr:0:completed`, `att:2:…:b:1:s:1:nr:0:completed`,
`att:1:…:b:0:s:1:nr:0:completed`, `att:2:…:b:2:s:0:nr:0:completed`; `sectioned` / `not_sectioned` reasons
`b:3:s:0:nr:0:bytes:0`, `b:1:s:0:nr:0:bytes:0`, `b:1:s:1:nr:0:bytes:701`, `b:0:s:1:nr:0:bytes:701`, `b:2:s:0:nr:0:bytes:0`.

## 4. Remaining validation (G2 stays open until these pass)

| Item | What passes | How |
|---|---|---|
| Reload and persistence parity | after a reload, the stored reply (text, blocks, section, Sources) equals what the live turn showed; copy gives the message text only | panel, one sectioned turn |
| Disconnect recovery | interrupt after the first `data` event (offline or Stop): history shows the stored reply with its section; a recovered resend returns the same reply; one charge | panel + `assistant_messages` + `business_usage` |
| Mobile layout | at 375 px no horizontal overflow in the waiting bubble's cards or in the final reply and section | panel at 375 px |
| VoiceOver (review F2) | a unit's arrival does not read whole tables aloud; the status label is not replaced | VoiceOver on macOS or iOS |
| Browser delivery and rendering | M2 in the browser: the first `data` row (DevTools snippet, review §5) and the moment cards appear, against `firstEnqueuedMs` | DevTools, at least 3 turns |
| Comparable switch-off baseline | the same questions with the switch off: planner calls, input and cached tokens, `totalMs`, and the next turn's input tokens (M5, M7) | owner's turns, `[assistant.timing]` and `[assistant.planning]` |

The switch-off baseline needs the switch changed or a non-admin owner account. Both are the owner's decision.

## 5. Planner issues observed (not Stage 1; for the next intelligence correctness cycle)

They are recorded in `assistant-routing-correctness-validation.md`, "Also for the next intelligence cycle".
In short: incomplete analytical requests (`2741ac3d`, `90b794a6`), invalid analytics `group_by` requests
(`90b794a6`), excessive context consumption (48k–133k input tokens per turn), and low prompt cache use (14.5%).
