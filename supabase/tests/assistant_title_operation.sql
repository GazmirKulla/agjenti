-- write_assistant_conversation 'title' (20261231210000_assistant_title_operation.sql). Only in a disposable *_test database; everything rolls back.
begin;
do $$ begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use a disposable *_test database'; end if;
end $$;
create temp table f as select gen_random_uuid() b, gen_random_uuid() u, gen_random_uuid() c, gen_random_uuid() r1, gen_random_uuid() r2;
insert into auth.users(id) select u from f;
insert into public.businesses(id,name,slug) select b,'Titles','titles-'||b from f;
insert into public.business_users(business_id,user_id,role) select b,u,'owner' from f;
do $$ declare b uuid:=(select b from f); u uuid:=(select u from f); c uuid:=(select c from f); r1 uuid:=(select r1 from f); r2 uuid:=(select r2 from f);
 v jsonb; rev integer; fp text:=repeat('a',64);
begin
 v:=public.write_assistant_conversation(b,u,c,'create');
 v:=public.write_assistant_conversation(b,u,c,'begin',(v->>'revision')::int,r1,jsonb_build_object('content','Sa kushton dërgesa?','fingerprint',fp));
 -- Before the reply is stored: refused.
 begin perform public.write_assistant_conversation(b,u,c,'title',null,r1,'{"title":"Dërgesat"}'); raise exception 'title before reply accepted';
 exception when others then if sqlerrm<>'migo_request_conflict' then raise; end if; end;
 v:=public.write_assistant_conversation(b,u,c,'finish',null,r1,'{"content":"300 lekë."}');
 rev:=(v->>'revision')::int;
 if (v->>'title_generated')::boolean then raise exception 'finish without title set one'; end if;
 v:=public.write_assistant_conversation(b,u,c,'title',null,r1,'{"title":"  Dërgesat  "}');
 if v->>'title'<>'Dërgesat' or not (v->>'title_generated')::boolean then raise exception 'title not stored %', v; end if;
 if (v->>'revision')::int<>rev then raise exception 'title bumped the revision'; end if;
 -- A second title (a racing turn) is a no-op.
 v:=public.write_assistant_conversation(b,u,c,'title',null,r1,'{"title":"Tjetër"}');
 if v->>'title'<>'Dërgesat' then raise exception 'second title overwrote'; end if;
 -- A manual rename is never overwritten.
 v:=public.write_assistant_conversation(b,u,c,'rename',rev,null,'{"title":"Emri im"}');
 v:=public.write_assistant_conversation(b,u,c,'title',null,r1,'{"title":"Dërgesat 2"}');
 if v->>'title'<>'Emri im' then raise exception 'rename overwritten'; end if;
 -- Invalid input and another user are refused.
 begin perform public.write_assistant_conversation(b,u,c,'title',null,r1,'{"title":""}'); raise exception 'empty title accepted';
 exception when others then if sqlerrm<>'migo_invalid' then raise; end if; end;
 begin perform public.write_assistant_conversation(b,gen_random_uuid(),c,'title',null,r1,'{"title":"X"}'); raise exception 'stranger accepted';
 exception when others then if sqlerrm<>'migo_forbidden' then raise; end if; end;
 begin perform public.write_assistant_conversation(b,u,c,'title',null,r2,'{"title":"X"}'); raise exception 'unknown request accepted';
 exception when others then if sqlerrm<>'migo_request_conflict' then raise; end if; end;
 raise notice 'PASS title: after the reply only, no revision bump, never over a title or a rename, input and identity checked';
end $$;
-- The panel: the title update reaches it through the realtime invalidation, and its next turn (sent with the revision
-- it had) is not mistaken for an edit in another window. Old instances still send the title with 'finish'.
do $$ declare b uuid:=(select b from f); u uuid:=(select u from f); c2 uuid:=gen_random_uuid(); c3 uuid:=gen_random_uuid();
 r uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); v jsonb; rev integer; sent bigint; fp text:=repeat('b',64);
begin
 v:=public.write_assistant_conversation(b,u,c2,'create');
 v:=public.write_assistant_conversation(b,u,c2,'begin',(v->>'revision')::int,r,jsonb_build_object('content','Pyetje','fingerprint',fp));
 v:=public.write_assistant_conversation(b,u,c2,'finish',null,r,'{"content":"Përgjigje."}');
 rev:=(v->>'revision')::int;
 if to_regclass('realtime.messages') is not null then
  execute 'select count(*) from realtime.messages' into sent;
  v:=public.write_assistant_conversation(b,u,c2,'title',null,r,'{"title":"Titull"}');
  rev:=(v->>'revision')::int;
  if (select count(*) from realtime.messages)<=sent then raise exception 'no realtime invalidation for the title'; end if;
 else
  v:=public.write_assistant_conversation(b,u,c2,'title',null,r,'{"title":"Titull"}');
  rev:=(v->>'revision')::int;
 end if;
 v:=public.write_assistant_conversation(b,u,c2,'begin',rev,r2,jsonb_build_object('content','Tjetër','fingerprint',repeat('c',64)));
 if v->>'pending_request'<>r2::text then raise exception 'next turn refused after the title'; end if;
 -- Old instance: finish carries the title (unchanged behaviour).
 v:=public.write_assistant_conversation(b,u,c3,'create');
 v:=public.write_assistant_conversation(b,u,c3,'begin',(v->>'revision')::int,r,jsonb_build_object('content','Pyetje','fingerprint',fp));
 v:=public.write_assistant_conversation(b,u,c3,'finish',null,r,'{"content":"Përgjigje.","title":"Nga finish"}');
 if v->>'title'<>'Nga finish' then raise exception 'finish title broken'; end if;
 raise notice 'PASS realtime invalidation sent, next turn accepted with the same revision, finish with a title still works';
end $$;
rollback;
