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
  if (select billing from assistant_messages where conversation_id = conv and request_id = r4 and role = 'assistant') is not null then
    raise exception 'An uncounted reply was marked counted';
  end if;
  update account_billing set extra_messages = 1 where user_id = owner;
  if consume_assistant_reply(bid, conv, r4) <> 'charged' or consume_assistant_reply(bid, conv, r4) <> 'settled' then
    raise exception 'An extra message was not used once';
  end if;
  if (select extra_messages from account_billing where user_id = owner) <> 0 then raise exception 'The extra message was not used'; end if;

  -- A new period: an unsettled older reply is counted in the current period, as a resend was before; a counted one is not.
  update assistant_messages set billing = null, created_at = now() - interval '40 days' where conversation_id = conv and request_id = r2 and role = 'assistant';
  update account_billing set extra_messages = 0 where user_id = owner;
  update account_usage set used = 5 where user_id = owner;
  last_period := (business_allowance(bid)->>'periodStart')::timestamptz;
  if consume_assistant_reply(bid, conv, r2) <> 'charged' or consume_assistant_reply(bid, conv, r1) <> 'settled' then
    raise exception 'Period change miscounted';
  end if;
  select used into used_now from account_usage where user_id = owner and period_start = last_period;
  if used_now <> 6 then raise exception 'The older reply was not counted in the current period'; end if;

  -- Deleting the conversation removes the replies and their marks, never the usage already counted.
  rev := (select revision from assistant_conversations where id = conv);
  perform write_assistant_conversation(bid, owner, conv, 'delete', rev);
  if consume_assistant_reply(bid, conv, r1) <> 'missing' then raise exception 'A deleted conversation was counted'; end if;
  if (select used from account_usage where user_id = owner and period_start = last_period) <> 6 then raise exception 'Deletion changed usage'; end if;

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
