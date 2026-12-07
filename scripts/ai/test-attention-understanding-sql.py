"""Run the attention understanding migration in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-attention-understanding-sql.py"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261208130000_attention_understanding.sql"
business, other, admin, owner, chat = [str(UUID(int=i)) for i in range(1, 6)]
source = f"unanswered:{chat}"
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="understanding-", dir="/tmp") as directory:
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
                    "create table businesses(id uuid primary key, name text); create table platform_admins(user_id uuid primary key);"
                    "grant select, update on businesses to authenticated, service_role;")
        assert not setup.startswith("ERROR"), setup
        applied = sql(migration.read_text())
        assert not applied.startswith("ERROR"), applied
        check("the migration applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        sql(f"insert into businesses values ('{business}','a'),('{other}','b'); insert into platform_admins values ('{admin}');")

        # The switch: off by default, changed only through the admin function.
        check("off by default", sql(f"select attention_understanding from businesses where id='{business}'") == "f")
        check("an owner cannot switch it on directly", "requires_admin_rpc" in sql(f"update businesses set attention_understanding=true where id='{business}'", "authenticated"))
        check("the service role cannot switch it directly", "requires_admin_rpc" in sql(f"update businesses set attention_understanding=true where id='{business}'", "service_role"))
        check("other columns stay writable", not sql(f"update businesses set name='c' where id='{business}'", "authenticated").startswith("ERROR"))
        check("a non-admin cannot use the function", "unauthorized" in sql(f"select set_attention_understanding('{business}','{owner}',true)", "service_role"))
        check("owners and anonymous cannot call the function",
              all("permission denied" in sql(f"select set_attention_understanding('{business}','{admin}',true)", role) for role in ("authenticated", "anon")))
        check("an admin switches one business on", sql(f"select set_attention_understanding('{business}','{admin}',true)", "service_role") == "t")
        check("only that business", sql("select string_agg(attention_understanding::text, ',' order by id) from businesses") == "true,false")
        check("an unknown business is refused", "unknown_business" in sql(f"select set_attention_understanding('{UUID(int=99)}','{admin}',true)", "service_role"))

        fp, ph = "a" * 32, "b" * 64
        def insert(b=business, outcome="no_action_needed", based="NULL", extra="", values=""):
            return sql(f"insert into business_attention_understandings(business_id,user_id,source_id,fingerprint,conversation_id,based_on,contract,prompt_hash,outcome{extra})"
                       f" values ('{b}','{owner}','{source}','{fp}','{chat}',{based},'attention-understanding-1','{ph}','{outcome}'{values})", "service_role")

        # Shape: a failure always says why, a recommendation always names its step.
        check("a reading is stored", insert() == "")
        check("failed needs its failure", "violates check" in insert(outcome="failed"))
        check("failure only on failed", "violates check" in insert(outcome="insufficient_evidence", based=f"'{UUID(int=7)}'", extra=",failure", values=",'timeout'"))
        check("a recommendation names its step", "violates check" in insert(outcome="action_recommended", based=f"'{UUID(int=8)}'"))
        check("a malformed source is refused", "violates check" in sql(
            f"insert into business_attention_understandings(business_id,user_id,source_id,fingerprint,conversation_id,contract,prompt_hash,outcome)"
            f" values ('{business}','{owner}','metric:x','{fp}','{chat}','c','{ph}','no_action_needed')", "service_role"))

        # Reuse: one reading per business, item, conversation state, contract and prompt; failures never block a retry.
        check("the same reading is stored once", "duplicate key" in insert())
        check("failures repeat freely", insert(outcome="failed", extra=",failure", values=",'timeout'") == "" and insert(outcome="failed", extra=",failure", values=",'timeout'") == "")
        check("a newer message is a new reading", insert(based=f"'{UUID(int=9)}'") == "")
        check("another business keeps its own reading for the same key", insert(b=other) == "")

        # Isolation: only the server reads and writes the table.
        check("owners cannot read readings", "permission denied" in sql("select count(*) from business_attention_understandings", "authenticated"))
        check("anonymous cannot read readings", "permission denied" in sql("select count(*) from business_attention_understandings", "anon"))
        check("a deleted business takes its readings", sql(f"delete from businesses where id='{other}'; select count(*) from business_attention_understandings where business_id='{other}'") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
