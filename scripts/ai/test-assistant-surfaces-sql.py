"""Run the assistant surfaces migration in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-assistant-surfaces-sql.py"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261217120000_assistant_surfaces.sql"
business, other, admin, member = [str(UUID(int=i)) for i in range(1, 5)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="surfaces-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None):
            prefix = f"set role {role};\n" if role else ""
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            out = result.stdout.strip().splitlines()
            return (out[-1] if out else "") if not result.returncode else "ERROR:" + result.stderr.strip()

        setup = sql("create role authenticated; create role anon; create role service_role bypassrls;"
                    "create table businesses(id uuid primary key, name text, timezone text);"
                    "create table platform_admins(user_id uuid primary key);"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "grant select, insert, update on businesses to authenticated, service_role;"
                    f"insert into businesses(id, name) values ('{business}','a'),('{other}','b');"
                    f"insert into platform_admins values ('{admin}');")
        assert not setup.startswith("ERROR"), setup
        check("the migration applies", not sql(migration.read_text()).startswith("ERROR"))
        check("it applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("every business starts with the switch off", sql("select count(*) from businesses where assistant_surfaces") == "0")

        check("the server key cannot turn it on directly",
              "assistant_features_require_admin_rpc" in sql(f"update businesses set assistant_surfaces = true where id = '{business}'", "service_role"))
        check("an owner's session cannot turn it on directly",
              "assistant_features_require_admin_rpc" in sql(f"update businesses set assistant_surfaces = true where id = '{business}'", "authenticated"))
        check("a new business cannot start with it on",
              "assistant_features_require_admin_rpc" in sql(f"insert into businesses(id, name, assistant_surfaces) values ('{UUID(int=9)}','c',true)", "service_role"))
        check("other columns still change without the function",
              not sql(f"update businesses set name = 'renamed' where id = '{business}'", "service_role").startswith("ERROR"))

        check("an owner's session cannot call the admin function",
              sql(f"select set_assistant_feature('{business}','{admin}','assistant_surfaces',true)", "authenticated").startswith("ERROR"))
        check("a user who is not a platform admin is refused",
              "unauthorized" in sql(f"select set_assistant_feature('{business}','{member}','assistant_surfaces',true)", "service_role"))
        check("an unknown feature is refused",
              "invalid_choice" in sql(f"select set_assistant_feature('{business}','{admin}','reference_vision',true)", "service_role"))
        check("an unknown business is refused",
              "unknown_business" in sql(f"select set_assistant_feature('{UUID(int=99)}','{admin}','assistant_surfaces',true)", "service_role"))

        check("a platform admin turns it on for one business",
              sql(f"select set_assistant_feature('{business}','{admin}','assistant_surfaces',true)", "service_role") == "t"
              and sql(f"select assistant_surfaces from businesses where id = '{business}'") == "t"
              and sql(f"select assistant_surfaces from businesses where id = '{other}'") == "f")
        check("the change is recorded with the admin's id",
              sql("select reason || '|' || ref from capability_events where capability = 'system.assistant_features'") == f"assistant_surfaces:on|{admin}")
        sql(f"select set_assistant_feature('{business}','{admin}','assistant_surfaces',true)", "service_role")
        check("setting the same value again records nothing",
              sql("select count(*) from capability_events where capability = 'system.assistant_features'") == "1")
        check("and turns it off again",
              sql(f"select set_assistant_feature('{business}','{admin}','assistant_surfaces',false)", "service_role") == "f"
              and sql(f"select assistant_surfaces from businesses where id = '{business}'") == "f"
              and sql("select count(*) from capability_events where capability = 'system.assistant_features'") == "2")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} checks passed")
raise SystemExit(1 if failed else 0)
