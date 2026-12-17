# Owner-answer candidates: durable decisions and customer-specific provenance (design, not implemented)

Status: design only. Nothing is implemented and no migration is applied. The deployed feature (main `81d9083f`) is unchanged.

## Problems it solves

1. **A rejected candidate reappears after reload.** "Nuk i përgjigjet kësaj pyetjeje" is kept only in the browser session.
2. **A customer-only answer has no persisted message provenance.** Only business-wide answers write a knowledge row, where `source.ref = message:<id>` is stored. A customer-only answer leaves no record of which of the owner's messages it came from.

## Smallest additive migration

One table. Nothing existing changes.

```sql
create table public.knowledge_request_candidate_decisions (
  business_id uuid not null references public.businesses(id) on delete cascade,
  request_id  uuid not null references public.knowledge_requests(id) on delete cascade,
  message_id  uuid not null references public.messages(id) on delete cascade,
  decision    text not null check (decision in ('used', 'rejected')),
  scope       text check (scope in ('customer', 'business')),   -- set only for 'used'
  edited      boolean,                                           -- 'used': the answer text differed from the message
  decided_by  uuid not null references auth.users(id),
  decided_at  timestamptz not null default now(),
  primary key (request_id, message_id)
);
```

- **RLS.** Same shape as `knowledge_requests`: business owners read their own rows. Writes go through the server action only, using the service role. `revoke all from anon, authenticated`; `grant select to authenticated`.
- **Business isolation.** The server writes `business_id` from the authenticated actor. A composite check (the request and the message belong to that business) runs in the server action before the insert, the same check `verifiedCandidate` already makes.
- **Retention.** The rows cascade with the business, the question and the message, so they disappear when any of them is deleted.

## Application changes (when approved)

- **`answerKnowledgeQuestion` with `fromMessage`.** It writes `used` with `scope` and `edited`, after the answer is saved, in the same server action. A failure of this write is recorded through tracking and does not undo the answer. The decision is a record, not part of the answer.
- **The reject button.** It becomes a server action that writes `rejected` (with the same `verifiedCandidate` checks). It is idempotent on the primary key: changing a decision is an upsert by the same owner.
- **Listing candidates.** It leaves out messages with any decision for that question. One read, joined by `request_id in (...)`.
- **Customer-only provenance.** The `used` row is the provenance: question → message → scope `customer`. Nothing goes into `knowledge_entries`.

## What a decision means (and does not)

- `used` means the owner chose this message as the starting point of their answer to this question. It is **not** proof that the message is factually correct, and **not** permission to generalise it:
  - A customer-scope decision never becomes business-wide knowledge.
  - Business-wide knowledge still requires the owner's explicit "Ruaje si njohuri" and the existing conflict check.
- `rejected` means the owner said that this message does not answer this question. It says nothing about the message's correctness for anything else, and it is not used to judge other messages.
- No automatic promotion, learning or ranking is built on these rows. They are measurable evidence (for example, how often candidates are used, edited or rejected) for a later, separately approved PTA step.

## Not included

- No separate feedback framework, no model call, no change to `knowledge_request.answer` or `begin_knowledge_resume`.
- The 200-message read limit of `ownerMessagesAfter` stays as it is. It can be revisited if production shows crowding.

## Deployment and rollback (for later)

- **Deployment:** apply the migration, then deploy the code. Old code ignores the table.
- **Rollback:** revert the code, then drop the table. No other object depends on it. Rejections go back to session-only.
