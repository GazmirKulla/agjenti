#!/bin/bash
# Step 1b migration on the production-equivalent schema (throwaway container, no network). Run from the worktree.
set -u
S=${WORK:?set WORK to a scratch directory holding prod-schema.sql and prod-fingerprint.json}; T=$(dirname "$0"); C=${CONTAINER:-agjenti-analytics-validate}
db() { local user=$1; shift; docker exec -i $C psql -X -At -v ON_ERROR_STOP=1 -U "$user" -d postgres "$@"; }
L="'businesses','business_users','platform_admins','capability_events','products','customers','conversations','orders','order_items','messages','knowledge_requests','bookings','business_usage'"
fp() { sed "s/:list/$L/g" $T/fingerprint.sql | db postgres -F' ' | sort; }
step() { echo; echo "== $1"; }

step "before: production schema, no analytics column; reading it fails (the executor treats that as off)"
fp > $S/fp-before.txt; diff -q <(jq -r '.fingerprint[] | "\(.k) \(.v)"' $S/prod-fingerprint.json | sort) $S/fp-before.txt && echo "fingerprint = production"
echo "select timezone, assistant_analytics from public.businesses limit 1;" | db postgres 2>&1 | head -1
db postgres -c "select pg_get_functiondef('public.set_assistant_feature(uuid,uuid,text,boolean)'::regprocedure)" > $S/prod-set-feature.sql
db postgres -c "select pg_get_functiondef('public.guard_assistant_features()'::regprocedure)" > $S/prod-guard.sql
db postgres -c "select pg_get_triggerdef(oid) from pg_trigger where tgname='assistant_features_guard'" > $S/prod-trigger.sql

step "apply 20261218120000_assistant_analytics.sql as postgres (the migration role)"
db postgres < supabase/migrations/20261218120000_assistant_analytics.sql 2>&1 | grep -v "^$" | grep -iv "notice" ; echo "exit ${PIPESTATUS[0]}"

step "post-migration checks (roles, switch, guard, business creation)"
db supabase_admin < supabase/tests/assistant_analytics_switch.sql 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^psql:[^ ]* //'

step "golden test on the real schema"
db supabase_admin -o /dev/null < supabase/tests/assistant_analytics.sql 2>&1 | grep -E "NOTICE|ERROR" | sed 's/^psql:[^ ]* //'

step "re-apply (idempotent)"
db postgres < supabase/migrations/20261218120000_assistant_analytics.sql > /dev/null 2>&1; echo "exit $?"
db supabase_admin < supabase/tests/assistant_analytics_switch.sql 2>&1 | grep -E "checks passed|ERROR" | sed 's/^psql:[^ ]* //'

step "rollback as written in the migration header"
{ echo "begin;"; echo "drop function public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer);"
  awk '/^create or replace function public.guard_assistant_features/,/^end \$\$;/' supabase/migrations/20261217120000_assistant_surfaces.sql
  echo "drop trigger if exists assistant_features_guard on public.businesses;"
  awk '/^create trigger assistant_features_guard/,/;$/' supabase/migrations/20261217120000_assistant_surfaces.sql
  awk '/^create or replace function public.set_assistant_feature/,/^end \$\$;/' supabase/migrations/20261217120000_assistant_surfaces.sql
  echo "revoke all on function public.set_assistant_feature(uuid, uuid, text, boolean), public.guard_assistant_features() from public, anon, authenticated;"
  echo "grant execute on function public.set_assistant_feature(uuid, uuid, text, boolean) to service_role;"
  echo "alter table public.businesses drop column assistant_analytics;"; echo "commit;"; } > $S/rollback.sql
db postgres < $S/rollback.sql 2>&1 | grep -iv notice | grep -v "^$"; echo "exit ${PIPESTATUS[0]}"
fp > $S/fp-after-rollback.txt; diff $S/fp-before.txt $S/fp-after-rollback.txt && echo "fingerprint after rollback = before (production)"
diff <(db postgres -c "select pg_get_functiondef('public.set_assistant_feature(uuid,uuid,text,boolean)'::regprocedure)") $S/prod-set-feature.sql >/dev/null && echo "set_assistant_feature restored exactly"
echo "select count(*) from pg_proc where proname='assistant_analytics';" | db postgres

step "apply again after rollback"
db postgres < supabase/migrations/20261218120000_assistant_analytics.sql > /dev/null 2>&1; echo "exit $?"
db supabase_admin < supabase/tests/assistant_analytics_switch.sql 2>&1 | grep -E "checks passed|ERROR" | sed 's/^psql:[^ ]* //'
