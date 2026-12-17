#!/bin/bash
# Local validation of 20261231220000_assistant_message_five_blocks.sql and its rollback, on a throwaway Postgres 17
# cluster (never a shared or production database). The table is a minimal assistant_messages with the original blocks
# column and inline check (20261124120000, first statement), so Postgres names the check itself, as in production.
#   D=$(mktemp -d); PG=/opt/homebrew/opt/postgresql@17/bin
#   $PG/initdb -D $D -U postgres -A trust && $PG/pg_ctl -D $D -o "-p 55432 -k $D -c listen_addresses=''" -l $D/log start
#   e2e/supabase/five-blocks-local.sh $D "$PWD"; $PG/pg_ctl -D $D stop
D=$1; REPO=$2; PG=/opt/homebrew/opt/postgresql@17/bin
q() { $PG/psql -h $D -p 55432 -U postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
try() { if q -c "$1" >/dev/null 2>$D/err; then echo "  ok      : $2"; else echo "  refused : $2 ($(grep -o 'violates check constraint "[a-z_0-9]*"' $D/err))"; fi; }
blocks() { python3 -c "import json,sys; n=int(sys.argv[1]); print(json.dumps([{'type':'metrics','version':1,'title':'B%d'%i,'items':[{'label':'x','value':1}]} for i in range(n)]))" $1; }
ins() { echo "insert into public.assistant_messages(role,kind,blocks) values('assistant','assistant','$(blocks $1)'::jsonb)"; }
big="insert into public.assistant_messages(role,kind,blocks) values('assistant','assistant',(select jsonb_agg(jsonb_build_object('t',repeat('x',20000))) from generate_series(1,4)))"

q -c "create table public.assistant_messages(id serial primary key, role text not null, kind text not null, content text)"
sed -n '/^alter table public.assistant_messages add column blocks jsonb/,/73728));/p' $REPO/supabase/migrations/20261124120000_assistant_message_blocks.sql | q
echo "constraint before: $(q -c "select conname from pg_constraint where conrelid='public.assistant_messages'::regclass and contype='c'")"
echo "1. before the migration"
for n in 1 4; do try "$(ins $n)" "$n blocks"; done
try "$(ins 5)" "5 blocks"
q -c "insert into public.assistant_messages(role,kind,content) values('user','user','hi')"
echo "rows before: $(q -c "select string_agg(coalesce(jsonb_array_length(blocks)::text,'null'),',' order by id) from public.assistant_messages")"
q -c "create table snapshot as select * from public.assistant_messages"

echo "2. apply the migration"
q -f $REPO/supabase/migrations/20261231220000_assistant_message_five_blocks.sql && echo "  applied"
echo "constraints: $(q -c "select string_agg(conname||' allows5='||(pg_get_constraintdef(oid) ilike '%between 1 and 5%')::text,' ') from pg_constraint where conrelid='public.assistant_messages'::regclass and contype='c'")"
echo "existing rows unchanged: $(q -c "select count(*) = 0 from (select * from snapshot except select * from public.assistant_messages) d")"
for n in 4 5; do try "$(ins $n)" "$n blocks"; done
try "$(ins 6)" "6 blocks"
try "$(ins 0)" "0 blocks (empty array)"
try "insert into public.assistant_messages(role,kind,blocks) values('user','user','$(blocks 1)'::jsonb)" "blocks on a user message"
try "$big" "4 blocks over the 73728-byte bound"
echo "re-apply (idempotent on name): "; q -f $REPO/supabase/migrations/20261231220000_assistant_message_five_blocks.sql && echo "  applied again"

echo "3. rollback with a 5-block reply stored"
q -c "create table snapshot2 as select * from public.assistant_messages"
echo "5-block rows: $(q -c "select count(*) from public.assistant_messages where jsonb_array_length(blocks)=5")"
q -f $REPO/supabase/operations/rollback_assistant_message_five_blocks.sql && echo "  rolled back"
echo "constraints: $(q -c "select string_agg(conname||' valid='||convalidated,' ') from pg_constraint where conrelid='public.assistant_messages'::regclass and contype='c'")"
echo "every row kept as it was: $(q -c "select count(*) = 0 from (select * from snapshot2 except select * from public.assistant_messages) d") ($(q -c "select count(*) from public.assistant_messages where jsonb_array_length(blocks)=5") five-block rows)"
try "$(ins 4)" "4 blocks"
try "$(ins 5)" "5 blocks (new write)"
id=$(q -c "select min(id) from public.assistant_messages where jsonb_array_length(blocks)=5")
try "update public.assistant_messages set content='edited' where id=$id" "update of a 5-block row, blocks unchanged"
try "update public.assistant_messages set blocks='$(blocks 4)'::jsonb where id=$id" "update of a 5-block row to 4 blocks"
echo "4. apply again after the rollback"
q -f $REPO/supabase/migrations/20261231220000_assistant_message_five_blocks.sql && echo "  applied"
echo "constraints: $(q -c "select string_agg(conname||' valid='||convalidated,' ') from pg_constraint where conrelid='public.assistant_messages'::regclass and contype='c'")"
try "$(ins 5)" "5 blocks"
