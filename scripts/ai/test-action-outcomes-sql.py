"""Run the Phase 5 outcome history migration (on top of the Phase 4 one) in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-action-outcomes-sql.py"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

root = Path(__file__).resolve().parents[2]
actions = root / "supabase/migrations/20261213120000_proactive_actions.sql"
migration = root / "supabase/migrations/20261214120000_action_outcomes.sql"
privileges = root / "supabase/migrations/20261214130000_proactive_privileges.sql"
business, other, owner = [str(UUID(int=i)) for i in range(1, 4)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="action-outcomes-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None):
            prefix = f"set role {role};\n" if role else ""
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            return result.stdout.strip() if not result.returncode else "ERROR:" + result.stderr.strip()

        setup = sql("create role authenticated; create role anon; create role service_role bypassrls;"
                    # As the platform does: every new table gets ALL for service_role unless a migration revokes it.
                    "alter default privileges in schema public grant all on tables to service_role;"
                    "create table businesses(id uuid primary key, name text, proactive_actions_seen boolean default true); create table platform_admins(user_id uuid primary key);"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "grant select, update on businesses to authenticated, service_role;"
                    f"insert into businesses(id, name) values ('{business}','a'),('{other}','b');")
        assert not setup.startswith("ERROR"), setup
        assert not sql(actions.read_text()).startswith("ERROR")
        before = sql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name='business_proposed_actions'")
        check("the migration applies", not sql(migration.read_text()).startswith("ERROR"))
        check("it applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("without the privilege fix the server key could rewrite history (the production gap)",
              sql("select has_table_privilege('service_role','business_action_outcomes','update')") == "t")
        check("the privilege fix applies, twice", not sql(privileges.read_text()).startswith("ERROR") and not sql(privileges.read_text()).startswith("ERROR"))
        check("the Phase 4 table is unchanged", sql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name='business_proposed_actions'") == before)
        check("no business flag changes", sql("select count(*) from businesses where proactive_actions") == "0")

        h = "a" * 64
        def action(state, biz=business, extra=""):
            cols, vals = {
                "executed": (",decided_by,decided_at,executed_at,receipt_id", f",'{owner}',now(),now(),'{UUID(int=50)}'"),
                "uncertain": (",decided_by,decided_at", f",'{owner}',now()"),
                "proposed": ("", ""),
            }[state]
            return sql("insert into business_proposed_actions(business_id,source_kind,source_id,requested_by,operation,input,preview,preview_hash,rationale,basis,prompt_hash,expires_at,state"
                       f"{cols}) values ('{biz}','finding',gen_random_uuid(),'{owner}','knowledge.save','{{\"id\":1}}','{{\"after\":1}}','{h}','arsye','{{knowledge:x}}','{h}',now()+interval '7 days','{state}'{vals}) returning id", "service_role")
        executed, uncertain, proposed, foreign = action("executed"), action("uncertain"), action("proposed"), action("executed", other)

        def outcome(verdict="pending", signature="1", reasons=("awaiting_observation",), **extra):
            body = {"evaluator": "action-outcome-1", "execution": "confirmed", "effect": "persisted", "situation": "not_observed", "verdict": verdict,
                    "sufficient": verdict != "pending", "coverage": {"days": 1, "coveredRuns": 0}, "reasons": list(reasons), "signature": signature * 64, **extra}
            return json.dumps(body).replace("'", "''")
        def record(act=executed, biz=business, role="service_role", **kw):
            return sql(f"select record_action_outcome('{biz}','{act}','{outcome(**kw)}')", role)

        check("the first outcome is recorded", record() == "t")
        check("the same outcome again records nothing", record() == "f" and sql("select count(*) from business_action_outcomes") == "1")
        check("a changed outcome is recorded", record(verdict="improved", signature="2", reasons=("correlation_only",)) == "t")
        check("going back to an earlier outcome is a change too", record() == "t" and sql("select count(*) from business_action_outcomes") == "3")
        check("the history keeps order and content", sql(f"select string_agg(verdict, ',' order by id) from business_action_outcomes where action_id='{executed}'") == "pending,improved,pending"
              and sql("select reasons from business_action_outcomes order by id limit 1 offset 1") == "{correlation_only}")
        check("an uncertain action can be measured", record(act=uncertain, verdict="execution_uncertain", signature="3", reasons=("receipt_missing",)) == "t")
        check("an action that never ran is refused", "unknown_action" in record(act=proposed))
        check("another business's action is refused", "unknown_action" in record(act=foreign))
        check("an unknown verdict is refused", "check" in record(verdict="success", signature="4").lower())
        check("a reason that is not a code is refused", "check" in record(signature="5", reasons=("Klienti u përgjigj",)).lower())
        check("a malformed signature is refused", "check" in record(signature="z").lower())
        check("owners and anonymous cannot record", all("permission denied" in record(role=role, signature="6") for role in ("authenticated", "anon")))
        check("owners and anonymous cannot read the history", all("permission denied" in sql("select count(*) from business_action_outcomes", role) for role in ("authenticated", "anon")))
        check("the service role cannot rewrite or delete history",
              "permission denied" in sql("update business_action_outcomes set verdict='improved'", "service_role")
              and "permission denied" in sql("delete from business_action_outcomes", "service_role")
              and "permission denied" in sql(f"insert into business_action_outcomes(business_id,action_id,evaluator,execution,effect,situation,verdict,sufficient,coverage,signature) values ('{business}','{executed}','x','confirmed','persisted','resolved','improved',true,'{{}}','{h}')", "service_role"))
        check("row level security is on", sql("select relrowsecurity from pg_class where relname='business_action_outcomes'") == "t")

        many = [str(i % 3) for i in range(12)]
        with ThreadPoolExecutor(max_workers=12) as pool:
            results = list(pool.map(lambda sig: record(act=uncertain, signature=chr(ord("a") + int(sig)), verdict="execution_uncertain", reasons=()), many))
        rows = sql(f"select string_agg(signature, ',' order by id) from business_action_outcomes where action_id='{uncertain}'").split(",")
        check("concurrent writers never record the same outcome twice in a row", all(a != b for a, b in zip(rows, rows[1:])) and not any(r.startswith("ERROR") for r in results))
        check("deleting an action takes its history", sql(f"delete from business_proposed_actions where id='{executed}'; select count(*) from business_action_outcomes where action_id='{executed}'") == "0")
        check("deleting a business takes all of it", sql(f"delete from businesses where id='{business}'; select count(*) from business_action_outcomes") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
