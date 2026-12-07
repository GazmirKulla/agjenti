"""Run the Phase 2B measurement migration (on top of 2A and 2B) in a private, disposable PostgreSQL cluster: who may record
feedback on a reading, how acknowledgement, acceptance, execution and resolution are kept apart, the cost per useful
reading, the holdout arm, and that the migration rolls back without breaking 2A.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-attention-reading-value-sql.py"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migrations = [root / f"supabase/migrations/{name}.sql" for name in
              ("20261208130000_attention_understanding", "20261209120000_attention_auto_reading", "20261209130000_attention_reading_value")]
business, other, member, outsider, chat, order, lead_chat = [str(UUID(int=i)) for i in range(1, 8)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="reading-value-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None):
            prefix = f"set role {role};\n" if role else ""
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            return result.stdout.strip() if not result.returncode else "ERROR:" + result.stderr.strip()

        setup = sql("create role authenticated; create role anon; create role service_role bypassrls; create schema auth;"
                    "create table auth.users(id uuid primary key);"
                    "create table businesses(id uuid primary key, name text); create table platform_admins(user_id uuid primary key);"
                    "create table business_users(business_id uuid, user_id uuid); create table blocked_modules(business_id uuid, module text);"
                    "create function business_module_allowed(p uuid, m text) returns boolean language sql stable as "
                    "$$ select not exists(select 1 from public.blocked_modules where business_id=p and module=m) $$;"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "create table business_attention_episodes(id bigint generated always as identity primary key, business_id uuid, user_id uuid,"
                    " source_id text, kind text, observed_at timestamptz, resolved_at timestamptz, stopped_at timestamptz);"
                    "create table business_attention_impressions(business_id uuid, user_id uuid, source_id text, kind text, day date);"
                    "create table order_shipments(order_id uuid, business_id uuid, state text, created_at timestamptz);"
                    "create table conversations(id uuid primary key, business_id uuid, lead_status text, lead_status_changed_at timestamptz);"
                    "create table ai_budget_reservations(business_id uuid, scope text, status text, estimate_microusd bigint, actual_microusd bigint, created_at timestamptz);"
                    "grant select, update on businesses to authenticated, service_role;"
                    "grant all on all tables in schema public to service_role;")
        assert not setup.startswith("ERROR"), setup
        for file in migrations[:2]:
            applied = sql(file.read_text())
            assert not applied.startswith("ERROR"), applied

        sql(f"insert into businesses values ('{business}','a'),('{other}','b'); insert into auth.users values ('{member}'),('{outsider}');"
            f"insert into business_users values ('{business}','{member}');")

        # Rollback compatibility: the 2A/2B write that runs in production today, before and after this migration.
        fp, ph, ch = "a" * 32, "b" * 64, "c" * 64
        def reading(source, outcome, user=f"'{member}'", origin=None, at="now()"):
            columns, values = ("", "") if origin is None else (",origin", f",'{origin}'")
            action = ",action_id,action_label,action_href" if outcome == "action_recommended" else ""
            action_values = ",'reply','Përgjigju','/b/a/inbox'" if outcome == "action_recommended" else ""
            return sql(f"insert into business_attention_understandings(business_id,user_id,source_id,fingerprint,conversation_id,based_on,contract,"
                       f"prompt_hash,context_hash,outcome,evidence,created_at{columns}{action}) values ('{business}',{user},'{source}','{fp}','{chat}',"
                       f"'{UUID(int=50)}','attention-understanding-3','{ph}','{ch}','{outcome}','x',{at}{values}{action_values}) returning id", "service_role")
        check("an owner's reading is stored before the measurement migration", not reading(f"unanswered:{chat}", "no_action_needed").startswith("ERROR"))
        applied = sql(migrations[2].read_text())
        assert not applied.startswith("ERROR"), applied
        check("the migration applies twice (idempotent)", not sql(migrations[2].read_text()).startswith("ERROR"))
        check("the same owner write works after it", not reading(f"unanswered:{chat}", "no_action_needed").startswith("ERROR"))

        # Who may record feedback on a reading.
        owner_reading = reading(f"unanswered:{chat}", "action_recommended", at="now() - interval '5 hours'")
        auto_reading = reading(f"order:{order}", "action_recommended", "NULL", "automatic", "now() - interval '3 hours'")
        lead_reading = reading(f"lead:{lead_chat}", "no_action_needed", "NULL", "automatic", "now() - interval '2 hours'")
        failed = sql(f"insert into business_attention_understandings(business_id,user_id,source_id,fingerprint,contract,prompt_hash,outcome,failure)"
                     f" values ('{business}','{member}','unanswered:{chat}','{fp}','attention-understanding-3','{ph}','failed','timeout') returning id", "service_role")
        record = lambda reading_id, source, choice, user=member, biz=business: sql(
            f"select record_reading_feedback('{biz}','{user}','{reading_id}','{source}','{choice}')", "service_role")
        check("owners and anonymous cannot call it directly",
              all("permission denied" in sql(f"select record_reading_feedback('{business}','{member}','{owner_reading}','unanswered:{chat}','useful')", r)
                  for r in ("authenticated", "anon")))
        check("a member follows a recommended step", record(owner_reading, f"unanswered:{chat}", "followed") == "t")
        check("following twice is counted once", record(owner_reading, f"unanswered:{chat}", "followed") == "t"
              and sql(f"select count(*) from business_attention_reading_feedback where reading_id='{owner_reading}'") == "1")
        check("a non-member is refused", record(owner_reading, f"unanswered:{chat}", "useful", outsider) == "f")
        check("another business's id is refused", record(owner_reading, f"unanswered:{chat}", "useful", biz=other) == "f")
        check("a reading of another item is refused", record(owner_reading, f"order:{order}", "useful") == "f")
        check("a failed reading cannot be rated", record(failed, f"unanswered:{chat}", "useful") == "f")
        check("a step that was not recommended cannot be followed", record(lead_reading, f"lead:{lead_chat}", "followed") == "f")
        check("an unknown choice is refused", "invalid_choice" in record(owner_reading, f"unanswered:{chat}", "great"))
        sql(f"insert into blocked_modules values ('{business}','orders')")
        check("a module the member may not open is refused", record(auto_reading, f"order:{order}", "useful") == "f")
        sql("delete from blocked_modules")
        check("an automatic reading can be rated by a member", record(auto_reading, f"order:{order}", "incorrect") == "t")
        sql("select pg_sleep(0.01)")
        check("a later rating replaces the earlier one", record(auto_reading, f"order:{order}", "useful") == "t")
        record(lead_reading, f"lead:{lead_chat}", "not_useful")

        # The stages: detection, acknowledgement, acceptance, execution, resolution; a disappearance is none of them.
        sql(f"""insert into business_attention_episodes(business_id,user_id,source_id,kind,observed_at,resolved_at,stopped_at) values
          ('{business}','{member}','unanswered:{chat}','unanswered_customer',now()-interval '9 hours',now()-interval '1 hour',null),
          ('{business}','{member}','order:{order}','stalled_order',now()-interval '30 hours',null,null),
          ('{business}','{member}','lead:{lead_chat}','waiting_lead',now()-interval '20 hours',null,now()-interval '1 hour');
          insert into business_attention_impressions values ('{business}','{member}','unanswered:{chat}','unanswered_customer',current_date),
          ('{business}','{outsider}','order:{order}','stalled_order',current_date);
          insert into order_shipments values ('{order}','{business}','created',now()-interval '30 minutes');
          insert into ai_budget_reservations values ('{business}','attention.auto','settled',900,400,now()),('{business}','attention.auto','expired',600,null,now()),
          ('{business}','attention.auto','released',600,null,now()),('{business}','attention.understand','settled',900,500,now()),
          ('{other}','attention.auto','settled',900,700,now());""")
        value = json.loads(sql(f"select attention_reading_value(now()-interval '1 day','{business}')", "service_role"))
        group = lambda kind, origin: next((g for g in value["groups"] if g["kind"] == kind and g["origin"] == origin), {})
        owner_unanswered = [g for g in value["groups"] if g["kind"] == "unanswered_customer" and g["origin"] == "owner"]
        u = {key: sum(g[key] for g in owner_unanswered) for key in ("readings", "followed", "executed", "acknowledged", "resolved", "resolution_not_measured")}
        check("failed readings are not counted", u["readings"] == 3)
        check("acknowledged only from a member's impression", u["acknowledged"] == 3 and group("stalled_order", "automatic").get("acknowledged") == 0)
        check("followed is acceptance, counted per reading", u["followed"] == 1)
        check("execution is the monitor's resolution after the reading, not before it", u["executed"] == 1)
        check("an unanswered customer's resolution is not measured, not assumed", u["resolved"] == 0 and u["resolution_not_measured"] == 3)
        o = group("stalled_order", "automatic")
        check("an order shipped after the reading is resolved, though the monitor saw no execution", o.get("resolved") == 1 and o.get("executed") == 0)
        check("the latest rating counts", o.get("useful") == 1 and o.get("incorrect") == 0 and o.get("rated") == 1)
        check("useful is acceptance", o.get("accepted") == 1)
        lead = group("waiting_lead", "automatic")
        check("a disappeared item is neither executed nor resolved", lead.get("disappeared") == 1 and lead.get("executed") == 0 and lead.get("resolved") == 0)
        check("not useful is not acceptance", lead.get("not_useful") == 1 and lead.get("accepted") == 0)
        followed = next(g for g in owner_unanswered if g["followed"])
        check("time from detection to the owner's action", abs(followed["median_hours_detection_to_action"] - 8) < 0.1)
        check("time from reading to the followed step is measured", followed["median_hours_reading_to_followed"] is not None)
        origins = {o["origin"]: o for o in value["origins"]}
        check("cost: settled at cost, expired at estimate, released free, this business only", origins["automatic"]["cost_microusd"] == 1000)
        check("cost per useful reading", origins["automatic"]["cost_per_useful_microusd"] == 1000 and origins["owner"]["cost_per_useful_microusd"] is None)
        import hashlib
        ids = [f"order:{UUID(int=i)}" for i in range(200)]
        expected = ",".join("control" if hashlib.md5(i.encode()).digest()[0] < 128 else "treatment" for i in ids)
        check("the holdout arm is fixed by the item id (first byte of its md5, as the planner computes it)",
              sql("select string_agg(attention_holdout_arm(s), ',' order by n) from unnest(array[" + ",".join(f"'{i}'" for i in ids) + "]) with ordinality t(s, n)") == expected)
        share = float(sql("select avg((attention_holdout_arm(md5(g::text))='control')::int) from generate_series(1,4000) g"))
        check("the holdout splits about half", 0.45 < share < 0.55)
        check("no holdout rows while no kind is read automatically", value["holdout"] == [])
        sql(f"select set_attention_auto_reading('{business}','{member}','{{stalled_order}}')")  # not an admin: refused, nothing changes
        sql(f"insert into platform_admins values ('{outsider}'); select set_attention_auto_reading('{business}','{outsider}','{{stalled_order}}')", "service_role")
        value = json.loads(sql(f"select attention_reading_value(now()-interval '2 days','{business}')", "service_role"))
        check("the holdout counts items of the kinds switched on", sum(h["items"] for h in value["holdout"]) == 1
              and value["holdout"][0]["kind"] == "stalled_order")
        check("the metrics are for the service role only", "permission denied" in sql(f"select attention_reading_value(now(),'{business}')", "authenticated"))

        # Rollback: the measurement objects go, 2A and 2B keep working.
        rollback = sql("begin; drop function attention_reading_value(timestamptz,uuid); drop function record_reading_feedback(uuid,uuid,uuid,text,text);"
                       "drop function attention_holdout_arm(text); drop table business_attention_reading_feedback; commit;")
        check("the rollback runs", not rollback.startswith("ERROR"))
        check("readings are kept and still written after the rollback",
              not reading(f"unanswered:{chat}", "no_action_needed").startswith("ERROR") and int(sql("select count(*) from business_attention_understandings")) == 7)
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=True, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
raise SystemExit(1 if failed else 0)
