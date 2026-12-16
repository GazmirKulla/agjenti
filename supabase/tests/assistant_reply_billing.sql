-- An Assistant reply is counted once, through the real conversation writes. Rolled back, so it runs with the suite.
-- Competing transactions and replies stored before the migration: assistant_reply_billing_concurrency.py.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  bid uuid := gen_random_uuid();
  bid2 uuid := gen_random_uuid();
  conv uuid := gen_random_uuid();
  conv2 uuid := gen_random_uuid();
  r1 uuid := gen_random_uuid();
  r2 uuid := gen_random_uuid();
  r3 uuid := gen_random_uuid();
  r4 uuid := gen_random_uuid();
  r5 uuid := gen_random_uuid();
  fp text := repeat('a', 64);
  used0 bigint;
  state text;
  rev integer;
  last_period timestamptz;
  used_now bigint;
begin
  insert into auth.users(id, email) values (owner, 'billing-' || owner || '@example.invalid'), (other, 'billing-' || other || '@example.invalid');
  insert into businesses(id, name, slug, billing_user_id) values
    (bid, 'Reply billing', 'reply-billing-' || left(bid::text, 8), owner),
    (bid2, 'Reply billing 2', 'reply-billing-' || left(bid2::text, 8), other);
  insert into business_users(business_id, user_id, role) values (bid, owner, 'owner'), (bid2, other, 'owner');
  perform write_assistant_conversation(bid, owner, conv, 'create');
  perform write_assistant_conversation(bid2, other, conv2, 'create');
  used0 := (business_allowance(bid)->>'used')::bigint;

  -- A stored reply is counted once; the resend that recovers it (or a lost response to a committed call) is not.
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'begin', rev, r1, jsonb_build_object('content', 'Pyetje', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r1, jsonb_build_object('content', 'Përgjigje'));
  if (select billing from assistant_messages where conversation_id = conv and request_id = r1 and role = 'assistant') is not null then
    raise exception 'A new reply must start unsettled';
  end if;
  state := consume_assistant_reply(bid, conv, r1);
  if state <> 'charged' then raise exception 'First count returned %', state; end if;
  if (write_assistant_conversation(bid, owner, conv, 'begin', rev, r1, jsonb_build_object('content', 'Pyetje', 'fingerprint', fp))->>'duplicate')::boolean is not true then
    raise exception 'The resend did not recover the stored reply';
  end if;
  for i in 1..3 loop
    state := consume_assistant_reply(bid, conv, r1);
    if state <> 'settled' then raise exception 'Resend % returned %', i, state; end if;
  end loop;
  if (business_allowance(bid)->>'used')::bigint <> used0 + 1 then raise exception 'One reply and three resends were not counted exactly once'; end if;

  -- A reply stored before counting ran (a crash) is counted by its resend, once.
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'begin', rev, r2, jsonb_build_object('content', 'Pyetje 2', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r2, jsonb_build_object('content', 'Përgjigje 2'));
  if consume_assistant_reply(bid, conv, r2) <> 'charged' or consume_assistant_reply(bid, conv, r2) <> 'settled' then
    raise exception 'A reply stored before counting was not counted once on resend';
  end if;
  if (business_allowance(bid)->>'used')::bigint <> used0 + 2 then raise exception 'Crash recovery miscounted'; end if;

  -- An onboarding question asked inside a planner turn is a reply too (counted before this change, still counted).
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'begin', rev, r5, jsonb_build_object('content', 'Pyetje 5', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r5, jsonb_build_object('content', 'Pyetje e Asistentit', 'question', jsonb_build_object('id', 'q')));
  if consume_assistant_reply(bid, conv, r5) <> 'charged' then raise exception 'An onboarding question reply was not counted'; end if;

  -- Another business cannot count, or read the state of, this business's reply; a failed turn is never counted.
  if consume_assistant_reply(bid2, conv, r1) <> 'missing' then raise exception 'Another business reached this reply'; end if;
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'begin', rev, r3, jsonb_build_object('content', 'Pyetje 3', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'fail', null, r3, jsonb_build_object('content', 'Dështoi'));
  if consume_assistant_reply(bid, conv, r3) <> 'missing' then raise exception 'An interrupted turn was counted'; end if;
  if consume_assistant_reply(bid, conv, gen_random_uuid()) <> 'missing' then raise exception 'An unknown request was counted'; end if;
  if (business_allowance(bid2)->>'used')::bigint <> 0 then raise exception 'The other payer was counted'; end if;

  -- Nothing left: not counted and left unsettled (as before); counted once when the payer has extra messages again.
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'begin', rev, r4, jsonb_build_object('content', 'Pyetje 4', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r4, jsonb_build_object('content', 'Përgjigje 4'));
  update account_usage set used = 1000 where user_id = owner;
  if consume_assistant_reply(bid, conv, r4) <> 'unavailable' then raise exception 'Counted with nothing left'; end if;
  if (select billing from assistant_messages where conversation_id = conv and request_id = r4 and role = 'assistant') <> 'unavailable' then
    raise exception 'A reply with nothing left to count was not marked unavailable';
  end if;
  if consume_assistant_reply(bid, conv, r4) <> 'unavailable' then raise exception 'Still nothing left'; end if;
  update account_billing set extra_messages = 1 where user_id = owner;
  if consume_assistant_reply(bid, conv, r4) <> 'charged' or consume_assistant_reply(bid, conv, r4) <> 'settled' then
    raise exception 'An extra message was not used once';
  end if;
  if (select extra_messages from account_billing where user_id = owner) <> 0 then raise exception 'The extra message was not used'; end if;

  -- Deleting the conversation removes the replies and their marks, never the usage already counted.
  last_period := (business_allowance(bid)->>'periodStart')::timestamptz;
  select used into used_now from account_usage where user_id = owner and period_start = last_period;
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'delete', rev);
  if consume_assistant_reply(bid, conv, r1) <> 'missing' then raise exception 'A deleted conversation was counted'; end if;
  if (select used from account_usage where user_id = owner and period_start = last_period) <> used_now then raise exception 'Deletion changed usage'; end if;

  -- Only the server may count.
  if has_function_privilege('authenticated', 'consume_assistant_reply(uuid,uuid,uuid)', 'execute')
     or has_function_privilege('anon', 'consume_assistant_reply(uuid,uuid,uuid)', 'execute')
     or not has_function_privilege('service_role', 'consume_assistant_reply(uuid,uuid,uuid)', 'execute') then
    raise exception 'consume_assistant_reply grants are wrong';
  end if;
  begin
    update assistant_messages set billing = 'charged' where conversation_id = conv2;
    insert into assistant_messages(conversation_id, seq, request_id, role, kind, content, billing) values (conv2, 99, gen_random_uuid(), 'user', 'user', 'x', 'charged');
    raise exception 'A user message was marked counted';
  exception when check_violation then null;
  end;
end $$;
rollback;

-- A real period change, through account_allowance's own period selection. now() cannot move, and a paid plan's period
-- depends only on now() and billing_anchor, so moving the anchor back is the clock moving forward: the selected period
-- start changes and account_allowance opens the next period's usage row itself.
begin;
do $$
declare
  owner uuid := gen_random_uuid();
  bid uuid := gen_random_uuid();
  conv uuid := gen_random_uuid();
  fp text := repeat('c', 64);
  r_charged uuid := gen_random_uuid(); r_unsettled uuid := gen_random_uuid(); r_new uuid := gen_random_uuid(); r_last uuid := gen_random_uuid();
  p1 timestamptz; p2 timestamptz; anchor timestamptz := now() - interval '5 days';
  biz_p1 bigint;
begin
  insert into auth.users(id, email) values (owner, 'period-' || owner || '@example.invalid');
  insert into businesses(id, name, slug, billing_user_id) values (bid, 'Period', 'period-' || left(bid::text, 8), owner);
  insert into business_users(business_id, user_id, role) values (bid, owner, 'owner');
  insert into account_billing(user_id, plan, billing_anchor, paid_until, extra_messages) values (owner, 'starter', anchor, now() + interval '60 days', 0)
    on conflict (user_id) do update set plan = excluded.plan, billing_anchor = excluded.billing_anchor, paid_until = excluded.paid_until, extra_messages = 0;
  perform write_assistant_conversation(bid, owner, conv, 'create');
  p1 := (business_allowance(bid)->>'periodStart')::timestamptz;
  if p1 <> anchor then raise exception 'Unexpected first period %', p1; end if;

  -- Period 1: one reply counted, one stored whose count never ran (a crash).
  perform write_assistant_conversation(bid, owner, conv, 'begin', (select revision from assistant_conversations where id = conv), r_charged, jsonb_build_object('content', 'a', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r_charged, '{"content":"A"}');
  if consume_assistant_reply(bid, conv, r_charged) <> 'charged' then raise exception 'Period 1 reply not counted'; end if;
  perform write_assistant_conversation(bid, owner, conv, 'begin', (select revision from assistant_conversations where id = conv), r_unsettled, jsonb_build_object('content', 'b', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r_unsettled, '{"content":"B"}');
  select used into biz_p1 from business_usage where business_id = bid and period_start = p1;
  if (select used from account_usage where user_id = owner and period_start = p1) <> 1 or biz_p1 <> 1 then raise exception 'Period 1 usage wrong'; end if;

  -- The clock moves one hour past the end of period 1.
  update account_billing set billing_anchor = anchor - ((anchor + interval '1 month') - now()) - interval '1 hour' where user_id = owner;
  p2 := (business_allowance(bid)->>'periodStart')::timestamptz;
  if not (p2 > p1 and p2 <= now()) then raise exception 'No new period selected (% → %)', p1, p2; end if;
  if (select count(*) from account_usage where user_id = owner) <> 2 then raise exception 'account_allowance did not open the new period'; end if;

  -- Resending the counted period-1 reply in period 2 counts nothing, in either period.
  if consume_assistant_reply(bid, conv, r_charged) <> 'settled' then raise exception 'Counted again across periods'; end if;
  -- The period-1 reply whose count never ran is counted once, in the period of its recovery (period 2), as before.
  if consume_assistant_reply(bid, conv, r_unsettled) <> 'charged' or consume_assistant_reply(bid, conv, r_unsettled) <> 'settled' then
    raise exception 'Unsettled period-1 reply miscounted';
  end if;
  if (select used from account_usage where user_id = owner and period_start = p1) <> 1 then raise exception 'Period 1 changed'; end if;
  if (select used from account_usage where user_id = owner and period_start = p2) <> 1 then raise exception 'Period 2 not counted once'; end if;
  if (select used from business_usage where business_id = bid and period_start = p1) <> biz_p1 then raise exception 'Business period 1 changed'; end if;
  if (select used from business_usage where business_id = bid and period_start = p2) <> 1 then raise exception 'Business period 2 not counted'; end if;

  -- Period 2, monthly allowance used up: an extra message is used, then nothing is left.
  update account_usage set used = 10000 where user_id = owner and period_start = p2;
  update account_billing set extra_messages = 1 where user_id = owner;
  perform write_assistant_conversation(bid, owner, conv, 'begin', (select revision from assistant_conversations where id = conv), r_new, jsonb_build_object('content', 'c', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r_new, '{"content":"C"}');
  if consume_assistant_reply(bid, conv, r_new) <> 'charged' then raise exception 'Extra message not used'; end if;
  if (select extra_messages from account_billing where user_id = owner) <> 0 or (select used from account_usage where user_id = owner and period_start = p2) <> 10000 then
    raise exception 'The extra bucket was not the one used';
  end if;
  perform write_assistant_conversation(bid, owner, conv, 'begin', (select revision from assistant_conversations where id = conv), r_last, jsonb_build_object('content', 'd', 'fingerprint', fp));
  perform write_assistant_conversation(bid, owner, conv, 'finish', null, r_last, '{"content":"D"}');
  if consume_assistant_reply(bid, conv, r_last) <> 'unavailable' then raise exception 'Counted with nothing left'; end if;
  if consume_assistant_reply(bid, conv, r_new) <> 'settled' or consume_assistant_reply(bid, conv, r_charged) <> 'settled' then raise exception 'Duplicate after exhaustion'; end if;
end $$;
rollback;
