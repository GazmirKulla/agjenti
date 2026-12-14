-- Several messages of one customer get one turn: the 5 s wait, its 15 s limit, what never joins, and the rejoin of
-- messages that came while the reply was written. Isolated database only. No Meta/OpenAI calls.
begin;
do $$
declare b uuid:=gen_random_uuid(); conn uuid:=gen_random_uuid(); c uuid; j workflow_inbound_queue; w record;
 
begin
 insert into businesses(id,name,slug,auto_reply) values(b,'Window test','window-test',true);
 insert into instagram_connections(id,business_id,ig_user_id,access_token_ciphertext,status) values(conn,b,'window-account','test','connected');

 -- A post, a question 2 s later and a photo 4 s later: one turn, ready 5 s after the last.
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel,created_at) values
  (b,conn,'p1','p1-a','{"externalMessageId":"p1-a","attachments":[{"kind":"share"}]}','instagram',now()-interval '6 seconds'),
  (b,conn,'p1','p1-b','{"externalMessageId":"p1-b","text":"sa kushton"}','instagram',now()-interval '4 seconds'),
  (b,conn,'p1','p1-c','{"externalMessageId":"p1-c","attachments":[{"kind":"image"}]}','instagram',now());
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p1-a'));
 if array_length(w.ids,1)<>3 or w.ready_at<>now()+interval '5 seconds' then raise exception 'post, question and photo not joined: %',w; end if;
 if exists(select 1 from claim_workflow_transport(array[b],null,null,true)) then raise exception 'claimed before the customer finished'; end if;
 if workflow_fragment_wait_ms(array[b],null,null) not between 1 and 3000 then raise exception 'worker not told to wait'; end if;
 update workflow_inbound_queue set created_at=created_at-interval '6 seconds' where business_id=b;
 select * into j from claim_workflow_transport(array[b],null,null,true);
 if j.external_id<>'p1-a' or jsonb_array_length(j.batch_payloads)<>3 then raise exception 'batch not claimed as one'; end if;
 if (select count(*) from workflow_inbound_queue where batch_parent_id=j.id and status='batched')<>2 then raise exception 'children not batched'; end if;

 -- Nothing new: no rejoin. A message meanwhile: the turn goes back with it, and waits for the customer to finish.
 if rejoin_workflow_batch(j.id,j.lease_token) then raise exception 'rejoined with nothing new'; end if;
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel,created_at)
  values(b,conn,'p1','p1-d','{"externalMessageId":"p1-d","text":"po"}','instagram',now());
 if not rejoin_workflow_batch(j.id,j.lease_token) then raise exception 'new message not rejoined'; end if;
 select * into w from workflow_fragment_window(j.id);
 if array_length(w.ids,1)<>4 or w.ready_at<>now()+interval '5 seconds' then raise exception 'rejoined window wrong: %',w; end if;
 begin perform rejoin_workflow_batch(j.id,j.lease_token); raise exception 'old lease accepted' using errcode='XX001';
 exception when raise_exception then if sqlerrm<>'lease_lost' then raise; end if; end;
 update workflow_inbound_queue set created_at=created_at-interval '6 seconds' where business_id=b;
 select * into j from claim_workflow_transport(array[b],null,null,true);
 if jsonb_array_length(j.batch_payloads)<>4 or j.batch_rejoins<>1 then raise exception 'rejoined batch lost a message'; end if;

 -- A turn that already committed something is never written again.
 insert into conversations(business_id,instagram_participant_id,instagram_connection_id,channel,status) values(b,'p1',conn,'instagram','active') returning id into c;
 insert into conversation_states(conversation_id,business_id) values(c,b);
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel) values(b,conn,'p1','p1-e','{"text":"?"}','instagram');
 insert into process_event_receipts(business_id,conversation_id,event_id,event_hash,job_id,revision) values(b,c,'action:x:dispatch',repeat('a',64),j.id,1);
 if rejoin_workflow_batch(j.id,j.lease_token) then raise exception 'a turn with an effect was rejoined'; end if;
 delete from process_event_receipts where job_id=j.id;
 update workflow_inbound_queue set batch_rejoins=2 where id=j.id;
 if rejoin_workflow_batch(j.id,j.lease_token) then raise exception 'rejoined without limit'; end if;

 -- A gap longer than 5 s starts another turn; a customer who keeps writing is answered 15 s after the first message.
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel,created_at) values
  (b,conn,'p2','p2-a','{"text":"a"}','instagram',now()-interval '9 seconds'),(b,conn,'p2','p2-b','{"text":"b"}','instagram',now()-interval '3 seconds');
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p2-a'));
 if array_length(w.ids,1)<>1 or w.ready_at>now() then raise exception 'finished turn kept waiting: %',w; end if;
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel,created_at)
  select b,conn,'p3','p3-'||s,'{"text":"x"}','instagram',now()-make_interval(secs=>16-s*4) from generate_series(0,4) s;
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p3-0'));
 if array_length(w.ids,1)<>4 or w.ready_at>now() then raise exception '15 s limit not kept: %',w; end if;

 -- Where the agent does not answer, nothing waits and nothing joins.
 insert into conversations(business_id,instagram_participant_id,instagram_connection_id,channel,status,auto_reply) values(b,'p4',conn,'instagram','paused',false);
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel) values
  (b,conn,'p4','p4-a','{"text":"a"}','instagram'),(b,conn,'p4','p4-b','{"text":"b"}','instagram');
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p4-a'));
 if w.payloads is not null or w.ready_at>clock_timestamp() then raise exception 'staff conversation delayed'; end if;

 -- A correction of an earlier message is its own turn, as a head and as a follower.
 insert into workflow_inbound_queue(business_id,connection_id,participant_id,external_id,payload,channel) values
  (b,conn,'p5','p5-a','{"text":"a"}','instagram'),(b,conn,'p5','p5-b','{"text":"b","contextMetadata":{"messageChange":{"kind":"edit"}}}','instagram');
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p5-a'));
 if array_length(w.ids,1)<>1 then raise exception 'correction joined a turn'; end if;
 select * into w from workflow_fragment_window((select id from workflow_inbound_queue where external_id='p5-b'));
 if w.payloads is not null then raise exception 'correction waited'; end if;

 if has_function_privilege('authenticated','rejoin_workflow_batch(bigint,uuid)','execute') or has_function_privilege('anon','rejoin_workflow_batch(bigint,uuid)','execute')
  or has_function_privilege('authenticated','workflow_agent_answers(workflow_inbound_queue)','execute') then raise exception 'Queue RPC exposed'; end if;
end $$;
rollback;
