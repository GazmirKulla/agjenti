"""Run the Phase 4 proactive actions migration in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-proactive-actions-sql.py"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261213120000_proactive_actions.sql"
privileges = root / "supabase/migrations/20261214130000_proactive_privileges.sql"
business, other, admin, owner, source = [str(UUID(int=i)) for i in range(1, 6)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="proactive-actions-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None):
            prefix = f"set role {role};\n" if role else ""
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            return result.stdout.strip() if not result.returncode else "ERROR:" + result.stderr.strip()

        # Existing columns and flags stand for the production ones: the migration must leave them as they are.
        setup = sql("create role authenticated; create role anon; create role service_role bypassrls;"
                    # As the platform does: every new table gets ALL for service_role unless a migration revokes it.
                    "alter default privileges in schema public grant all on tables to service_role;"
                    "create table businesses(id uuid primary key, name text, attention_findings boolean not null default false); create table platform_admins(user_id uuid primary key);"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text check (reason is null or (reason ~ '^[A-Za-z0-9_.:-]+$' and length(reason) <= 80)), ref text, mode text);"
                    "grant select, update on businesses to authenticated, service_role;"
                    f"insert into businesses values ('{business}','a',true),('{other}','b',false); insert into platform_admins values ('{admin}');")
        assert not setup.startswith("ERROR"), setup
        check("the migration applies", not sql(migration.read_text()).startswith("ERROR"))
        check("it applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("without the privilege fix the server key could delete proposals (the production gap)",
              sql("select has_table_privilege('service_role','business_proposed_actions','delete')") == "t")
        sql("create table business_action_outcomes(id int)")
        check("the privilege fix applies", not sql(privileges.read_text()).startswith("ERROR"))
        sql("drop table business_action_outcomes")
        check("existing flags are untouched", sql("select string_agg(attention_findings::text, ',' order by name) from businesses") == "true,false")

        # The switch: off for every business, changed only through the admin function, recorded when it changes.
        check("off for every business", sql("select count(*) from businesses where proactive_actions") == "0")
        check("an owner cannot switch it on directly", "requires_admin_rpc" in sql(f"update businesses set proactive_actions=true where id='{business}'", "authenticated"))
        check("the service role cannot either", "requires_admin_rpc" in sql(f"update businesses set proactive_actions=true where id='{business}'", "service_role"))
        check("other columns stay writable", not sql(f"update businesses set name='c' where id='{business}'", "authenticated").startswith("ERROR"))
        check("a non-admin cannot use the function", "unauthorized" in sql(f"select set_proactive_actions('{business}','{owner}',true)", "service_role"))
        check("owners and anonymous cannot call it",
              all("permission denied" in sql(f"select set_proactive_actions('{business}','{admin}',true)", role) for role in ("authenticated", "anon")))
        check("an admin switches one business on", sql(f"select set_proactive_actions('{business}','{admin}',true)", "service_role") == "t"
              and sql("select string_agg(id::text, ',') from businesses where proactive_actions") == business)
        check("recorded once as a system event", sql("select string_agg(agent||'/'||capability||'/'||point||'/'||reason, ';') from capability_events") == "system/system.proactive_actions/configured/on")
        sql(f"select set_proactive_actions('{business}','{admin}',true)", "service_role")
        check("the same choice again records nothing", sql("select count(*) from capability_events") == "1")
        check("an unknown business is refused", "unknown_business" in sql(f"select set_proactive_actions('{UUID(int=99)}','{admin}',true)", "service_role"))

        # The proposals: their states keep their facts; one open per source; only the server reads or writes them.
        h = "a" * 64
        def insert(state="proposed", extra_cols="", extra_vals="", src=source, operation="knowledge.save"):
            return sql("insert into business_proposed_actions(business_id,source_kind,source_id,requested_by,operation,input,preview,preview_hash,rationale,basis,prompt_hash,expires_at,state"
                       f"{extra_cols}) values ('{business}','finding','{src}','{owner}','{operation}','{{\"id\":1}}','{{\"after\":1}}','{h}','arsye','{{knowledge:x}}','{h}',now()+interval '7 days','{state}'{extra_vals}) returning id", "service_role")
        first = insert()
        check("a proposal is stored", len(first) == 36)
        check("one open proposal per source", "business_proposed_actions_open" in insert())
        check("an approval needs who and when",
              "check" in sql(f"update business_proposed_actions set state='executing' where id='{first}'", "service_role").lower())
        check("approved: claimed once by a conditional update",
              sql(f"update business_proposed_actions set state='executing', decided_by='{owner}', decided_at=now() where id='{first}' and state='proposed' returning 1", "service_role") == "1"
              and sql(f"update business_proposed_actions set state='executing', decided_by='{owner}', decided_at=now() where id='{first}' and state='proposed' returning 1", "service_role") == "")
        check("executed needs its receipt", "check" in sql(f"update business_proposed_actions set state='executed', executed_at=now() where id='{first}'", "service_role").lower())
        check("failed needs its code", "check" in sql(f"update business_proposed_actions set state='failed' where id='{first}'", "service_role").lower())
        check("executed with its receipt", sql(f"update business_proposed_actions set state='executed', executed_at=now(), receipt_id='{UUID(int=50)}' where id='{first}' returning state", "service_role") == "executed")
        check("a new proposal is allowed once the earlier one closed", len(insert()) == 36)
        check("an unknown state is refused", "check" in insert("done", src=str(UUID(int=6))).lower())
        check("an operation name must look like a registry key", "check" in insert(src=str(UUID(int=7)), operation="drop table").lower())

        many = [str(UUID(int=200 + i)) for i in range(6)]
        with ThreadPoolExecutor(max_workers=12) as pool:
            results = list(pool.map(lambda s: insert(src=s), many + many))
        check("twelve concurrent proposals over six sources: six stored", sum(len(r) == 36 for r in results) == 6
              and sql(f"select count(*) from business_proposed_actions where source_id in ({','.join(repr(s) for s in many)})") == "6")
        check("owners and anonymous cannot read or write proposals",
              all("permission denied" in sql("select count(*) from business_proposed_actions", role) for role in ("authenticated", "anon"))
              and "permission denied" in sql(f"update business_proposed_actions set state='rejected' where id='{first}'", "authenticated"))
        check("the service role cannot delete them", "permission denied" in sql(f"delete from business_proposed_actions where id='{first}'", "service_role"))
        check("row level security is on", sql("select relrowsecurity from pg_class where relname='business_proposed_actions'") == "t")
        check("a deleted business takes its proposals", sql(f"delete from businesses where id='{business}'; select count(*) from business_proposed_actions") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
