"""Run the real attention migrations and concurrent RPC sessions in a private, disposable PostgreSQL cluster."""
import concurrent.futures
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migrations = root / "supabase/migrations"
business, other, owner, admin = [str(UUID(int=i)) for i in range(1, 5)]


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def item(i, kind="handoff"):
    return dict(id=f"{kind}:{i}", kind=kind, title=f"Item {i}", detail="Evidence", href="/work", action="Open")


with tempfile.TemporaryDirectory(prefix="attention-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True)
    try:
        def sql(statement):
            return subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres",
                                   "-U", os.environ["USER"], "-v", "ON_ERROR_STOP=1"], input=statement,
                                  text=True, stdout=subprocess.PIPE, check=True).stdout.strip()

        sql("""
          create role authenticated; create role anon; create role service_role bypassrls;
          create schema auth; create table auth.users(id uuid primary key); create table businesses(id uuid primary key);
          create table business_users(business_id uuid, user_id uuid); create table platform_admins(user_id uuid);
          create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
          create function is_business_member(uuid) returns boolean language sql as $$ select false $$;
          create table denied_attention_modules(business_id uuid, module text);
          create function business_module_allowed(uuid,text) returns boolean language sql as $$
            select not exists(select 1 from public.denied_attention_modules where business_id=$1 and module=$2) $$;

        """)
        events = (migrations / "20261119140000_capability_events.sql").read_text()
        sql(events[events.index("create table if not exists public.capability_events"):events.index("create or replace function")])
        sql((migrations / "20261120130000_capability_events_platform.sql").read_text())
        benchmark = (migrations / "20261204200000_intelligence_benchmark.sql").read_text()
        sql(benchmark[benchmark.index("create table public.benchmark_failure_cases"):benchmark.index("alter table public.benchmark_runs")])
        shared = (migrations / "20261104013822_shared_business_operations.sql").read_text()
        sql(shared[shared.index("create function public.assert_business_operator"):shared.index("create function public.protect_product_history")])
        sql("begin;\n" + shared[shared.index("create table public.business_attention_preferences"):])
        sql((migrations / "20261204230000_attention_feedback.sql").read_text())
        for migration in sorted(migrations.glob("*_proactive_attention.sql")):
            sql(migration.read_text())
        sql((migrations / "20261207120000_attention_metrics_members.sql").read_text())
        sql(f"""insert into businesses values ('{business}'),('{other}');
          insert into auth.users values ('{owner}'),('{admin}'); insert into platform_admins values ('{admin}');
          insert into business_users values ('{business}','{owner}'),('{other}','{owner}');
          select configure_attention('{business}','{owner}',true,false);
          select configure_attention('{other}','{owner}',true,false);""")

        def check(items, tenant=business):
            payload = json.dumps(items).replace("'", "''")
            return int(sql(f"select record_attention_check('{tenant}','{owner}','{payload}'::jsonb);"))

        problems = []
        def verify(name, passed):
            print(("PASS " if passed else "FAIL ") + name, flush=True)
            if not passed:
                problems.append(name)

        original = item(1)
        verify("initial observation", check([original]) == 1)
        verify("presentation metadata cannot notify again", check([{**original, "action":"View", "href":"/new", "more":3}]) == 0)
        sql("truncate business_attention_events; update business_attention_preferences set last_items='[]',checked_at=null;")
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            totals = list(pool.map(lambda b: check([item(i) for i in range(9)], b), [business, other]))
        verify("five across concurrent checks in two businesses for the same owner", sum(totals) == 5)
        try:
            sql(f"select configure_attention('{business}','{admin}',true,false)")
            refused = False
        except subprocess.CalledProcessError:
            refused = True
        verify("non-member admin cannot opt in", refused)
        # A Phase 0 writer can run during release skew. Its legacy snapshot carries no
        # detector evidence. Truncation and disablement likewise cannot assert resolution.
        lead = {**item(1, "waiting_lead"), "id": "lead:00000000-0000-0000-0000-000000000005"}
        sql(f"update business_attention_preferences set last_items='{json.dumps([lead])}' where business_id='{business}'")
        check([])
        verify("legacy/incomplete snapshot cannot resolve a detector", sql("select count(*) from business_attention_feedback where kind='waiting_lead' and state='resolved'") == "0")
        try:
            sql("insert into benchmark_failure_cases(subsystem,description,anonymized) values ('attention','Synthetic case','[]')")
            accepted = True
        except subprocess.CalledProcessError:
            accepted = False
        verify("AIB storage accepts attention failures", accepted)
        sql("truncate business_attention_events,business_attention_feedback; update business_attention_preferences set last_items='[]',checked_at=null")
        def set_detectors(kinds, expected):
            return sql(f"select set_attention_detectors('{business}','{admin}',array{json.dumps(kinds).replace(chr(34), chr(39))}::text[],{expected})")

        def envelope(items, counts, retain=None, revision=1, resolved=None):
            last = sql(f"select checked_at from business_attention_preferences where business_id='{business}'")
            return dict(items=items, counts=counts, resolved=resolved or [], retain=retain or [], candidates=[x['id'] for x in items], expected=last or None, revision=revision, preferenceRevision=int(sql(f"select preference_revision from business_attention_preferences where business_id='{business}'")))

        verify("pilot starts empty", sql(f"select cardinality(attention_detectors) from businesses where id='{business}'") == "0")
        set_detectors(["waiting_lead"], 0)
        verify("committed admin switch is audited", sql("select count(*) from capability_events where capability='system.attention_pilot' and point='enabled'") == "1")
        first = envelope([lead], {"waiting_lead":1})
        verify("first detector notice", check(first) == 1)
        verify("copy edits do not notify a second time", check(envelope([{**lead,"title":"New label","detail":"Other rendering"}],{"waiting_lead":1})) == 0)
        check(envelope([], {"waiting_lead":9}, [lead["id"]]))
        verify("off-page object stays open", sql("select count(*) from business_attention_episodes where resolved_at is null and stopped_at is null") == "1"
               and sql("select count(*) from business_attention_feedback where state='resolved'") == "0")
        check(envelope([], {"waiting_lead":0}, resolved=[lead["id"]]))
        verify("complete evidence resolves exactly once", sql("select count(*) from business_attention_feedback where state='resolved'") == "1")
        returned = envelope([lead], {"waiting_lead":1})
        verify("new episode reappears on recurrence", check(returned) == 1)
        try:
            check(returned)
            stale_refused = False
        except subprocess.CalledProcessError:
            stale_refused = True
        verify("out-of-order checkpoint refused", stale_refused)
        set_detectors([], 1)
        check(envelope([], {}, revision=2))
        verify("disabled detector censored instead of resolved", sql("select count(*) from business_attention_episodes where stopped_at is not null") == "1"
               and sql("select count(*) from business_attention_feedback where state='resolved'") == "1")
        set_detectors(["waiting_lead"], 2)
        check(envelope([lead], {"waiting_lead":1}, revision=3))
        sql(f"select configure_attention('{business}','{owner}',false,true); select configure_attention('{business}','{owner}',true,false)")
        check(envelope([], {"waiting_lead":0}, revision=3))
        verify("a gap in owner monitoring does not manufacture resolution", sql("select count(*) from business_attention_feedback where state='resolved'") == "1")
        # The signed-in application calls service-only functions after verifying the session.
        def refused(statement):
            try:
                sql(statement)
            except subprocess.CalledProcessError:
                return True
            return False

        verify("authenticated clients cannot forge a pilot change", refused(f"set role authenticated; select set_attention_detectors('{business}','{admin}',array[]::text[],3)"))
        verify("tenant member cannot operate the pilot control", refused(f"set role service_role; select set_attention_detectors('{business}','{owner}',array[]::text[],3)"))
        sql("grant update,select on businesses to service_role")
        # As in production: the service role reads memberships (the pilot metrics count members only).
        sql("grant select on business_users to service_role")
        verify("direct service update cannot bypass the audit", refused(f"set role service_role; update businesses set attention_detectors='{{}}' where id='{business}'"))
        verify("outdated admin form cannot change enrollment", refused(f"select set_attention_detectors('{business}','{admin}',array[]::text[],0)"))
        check(envelope([lead], {"waiting_lead":1}, revision=3))
        incomplete = envelope([], {}, revision=3)
        try:
            check(incomplete)
        except subprocess.CalledProcessError:
            pass
        verify("missing coverage for an enabled and permitted detector preserves its open episode",
               sql("select count(*) from business_attention_episodes where resolved_at is null and stopped_at is null") == "1")
        key = lead["id"]
        choice = dict(source_id=key,kind="waiting_lead",state="dismissed",reason="incorrect",fingerprint=sql(f"select md5('{key}')"))
        feedback_rpc = f"select record_detector_feedback('{business}','{owner}',3,'{json.dumps(choice)}')"
        evidence_json = json.dumps([dict(id=key, kind="waiting_lead")])
        impression_rpc = f"select record_attention_impressions('{business}','{owner}','{evidence_json}')"
        sql(feedback_rpc)
        verify("a confirmed owner action counts the impression if the render beacon arrives late",
               sql("select count(*) from business_attention_impressions")=="1")
        sql(f"set role service_role; {impression_rpc}; {impression_rpc}; {feedback_rpc}; {feedback_rpc};")
        metrics_rpc = f"select attention_pilot_metrics(current_date::timestamptz-interval '1 day','{business}')"
        metrics = json.loads(sql("set role service_role; "+metrics_rpc))
        cohort = next(row for row in metrics["detectors"] if row["kind"]=="waiting_lead")
        verify("two refreshes and two clicks contribute one shown and one incorrect impression",
               cohort["shown"] == 1 and cohort.get("incorrect_shown") == 1)
        verify("foreign business metrics exclude this owner's impressions", json.loads(sql(metrics_rpc.replace(business, other)))["detectors"] == [])
        sql(f"""insert into business_attention_feedback(business_id,user_id,source_id,kind,state,reason,fingerprint)
          values ('{business}','{admin}','operation-plan:1','operation_plan','dismissed','not_important',md5('x'))""")
        verify("a non-member admin's choice is not counted in the pilot metrics",
               all(row["kind"] != "operation_plan" for row in json.loads(sql("set role service_role; "+metrics_rpc))["feedback"]))
        sql(f"delete from business_attention_feedback where user_id='{admin}'")
        sql(f"insert into denied_attention_modules values ('{business}','leads')")
        verify("module denial prevents detector feedback", sql(feedback_rpc) == "f")
        sql("truncate business_attention_impressions")
        sql(impression_rpc)
        verify("module denial prevents detector impressions", sql("select count(*) from business_attention_impressions")=="0")
        check(envelope([], {}, revision=3))
        verify("losing module access censors the episode", sql("select count(*) from business_attention_episodes where resolved_at is null and stopped_at is null")=="0")
        sql("truncate denied_attention_modules, business_attention_events, business_attention_feedback")
        check(envelope([lead], {"waiting_lead":1}, revision=3))
        check(envelope([], {"waiting_lead":0}, revision=3))
        verify("disappearance without a confirmed object transition is excluded from resolutions",
               sql("select count(*) from business_attention_feedback where state='resolved'")=="0")
        sql("truncate business_attention_events")
        observations = [{**item(i), "severity":"normal"} for i in range(8)] + [{**item(99), "severity":"urgent"}]
        payload = envelope(observations, {"waiting_lead":0}, revision=3)
        def race(_):
            try:
                return check(payload)
            except subprocess.CalledProcessError:
                return "stale"
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(race, range(2)))
        verify("concurrent structured checkpoints commit once, retain the urgent notice and obey quota",
               sorted(map(str,results)) == ["5","stale"] and sql("select count(*) from business_attention_events where source_id='handoff:99'")=="1")
        sql("update business_attention_events set created_at=((now() at time zone 'UTC')::date::timestamp at time zone 'UTC') - interval '1 second'")
        verify("previous UTC day's notices do not consume today's quota", check(envelope([item(101)], {"waiting_lead":0}, revision=3))==1)
        stale = json.dumps(envelope([],{"waiting_lead":0},revision=3))
        statement = f"select record_attention_check('{business}','{owner}','{stale}')"
        sql(f"delete from business_users where business_id='{business}' and user_id='{owner}'")
        verify("membership lost after the evidence read cannot report a successful clean check", refused(statement))
        sql(f"insert into business_users values ('{business}','{owner}'); select configure_attention('{business}','{owner}',false,true)")
        verify("opting out during a structured check cannot be tracked as successful", refused(statement))
        verify("stale legacy workers still skip an opted-out owner", check([])==0)
        assert not problems, problems
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "-m", "fast", "stop"], check=True)
