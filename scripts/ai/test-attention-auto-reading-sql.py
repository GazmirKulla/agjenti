"""Run the Phase 2B automatic reading migration (on top of the 2A one) in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-attention-auto-reading-sql.py"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

root = Path(__file__).resolve().parents[2]
understanding = root / "supabase/migrations/20261208130000_attention_understanding.sql"
migration = root / "supabase/migrations/20261209120000_attention_auto_reading.sql"
reason_fix = root / "supabase/migrations/20261212120000_attention_auto_reading_event_reason.sql"
business, other, admin, owner, chat = [str(UUID(int=i)) for i in range(1, 6)]
source = f"unanswered:{chat}"
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="auto-reading-", dir="/tmp") as directory:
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
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text check (reason is null or (reason ~ '^[A-Za-z0-9_.:-]+$' and length(reason) <= 80)), ref text, mode text);"
                    "grant select, update on businesses to authenticated, service_role;")
        assert not setup.startswith("ERROR"), setup
        for file in (understanding, migration, reason_fix):
            applied = sql(file.read_text())
            assert not applied.startswith("ERROR"), applied
        check("the migration applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("the event-reason fix applies on top again", not sql(reason_fix.read_text()).startswith("ERROR"))
        sql(f"insert into businesses values ('{business}','a'),('{other}','b'); insert into platform_admins values ('{admin}');")

        # The setting: no kind by default, changed only through the admin function, recorded when it changes.
        check("off by default", sql(f"select cardinality(attention_auto_reading) from businesses where id='{business}'") == "0")
        check("an owner cannot set it directly", "requires_admin_rpc" in sql(f"update businesses set attention_auto_reading='{{stalled_order}}' where id='{business}'", "authenticated"))
        check("the service role cannot set it directly", "requires_admin_rpc" in sql(f"update businesses set attention_auto_reading='{{stalled_order}}' where id='{business}'", "service_role"))
        check("other columns stay writable", not sql(f"update businesses set name='c' where id='{business}'", "authenticated").startswith("ERROR"))
        check("a non-admin cannot use the function", "unauthorized" in sql(f"select set_attention_auto_reading('{business}','{owner}','{{stalled_order}}')", "service_role"))
        check("owners and anonymous cannot call the function",
              all("permission denied" in sql(f"select set_attention_auto_reading('{business}','{admin}','{{stalled_order}}')", role) for role in ("authenticated", "anon")))
        check("an unknown kind is refused", "invalid_kinds" in sql(f"select set_attention_auto_reading('{business}','{admin}','{{metric}}')", "service_role"))
        check("an admin sets kinds, sorted and without repeats",
              sql(f"select set_attention_auto_reading('{business}','{admin}','{{unanswered_customer,stalled_order,stalled_order}}')", "service_role") == "{stalled_order,unanswered_customer}")
        check("only that business", sql(f"select cardinality(attention_auto_reading) from businesses where id='{other}'") == "0")
        check("the change is recorded once, as a system event",
              sql("select string_agg(agent||'/'||capability||'/'||point||'/'||reason, ';') from capability_events") == "system/system.attention_auto_reading/configured/stalled_order:unanswered_customer")
        sql(f"select set_attention_auto_reading('{business}','{admin}','{{stalled_order,unanswered_customer}}')", "service_role")
        check("the same choice again records nothing", sql("select count(*) from capability_events") == "1")
        check("switching it off is recorded too, as 'none'", sql(f"select set_attention_auto_reading('{business}','{admin}','{{}}')", "service_role") == "{}"
              and sql("select reason from capability_events order by ctid desc limit 1") == "none")
        sql(f"select set_attention_auto_reading('{business}','{admin}','{{stalled_order,unanswered_customer}}')", "service_role")
        check("an unknown business is refused", "unknown_business" in sql(f"select set_attention_auto_reading('{UUID(int=99)}','{admin}','{{}}')", "service_role"))

        # Readings: an automatic one has no person; an owner's always has one; earlier rows stay the owner's.
        fp, ph, ch = "a" * 32, "b" * 64, "c" * 64
        def insert(user=f"'{owner}'", origin=None):
            columns, values = ("", "") if origin is None else (",origin", f",'{origin}'")
            return sql(f"insert into business_attention_understandings(business_id,user_id,source_id,fingerprint,conversation_id,based_on,contract,prompt_hash,context_hash,outcome{columns})"
                       f" values ('{business}',{user},'{source}','{fp}','{chat}','{UUID(int=7)}','attention-understanding-2','{ph}','{ch}','no_action_needed'{values})", "service_role")
        check("an owner's reading keeps working as before", insert() == "" and sql("select origin from business_attention_understandings limit 1") == "owner")
        check("an automatic reading has no person", insert("NULL", "automatic") == "")
        check("an automatic reading cannot carry a person", "violates check" in insert(origin="automatic"))
        check("an owner's reading needs its person", "violates check" in insert("NULL"))
        check("an unknown origin is refused", "violates check" in insert(origin="system"))

        # Claims: one worker per situation, one retry after a failure worth retrying, final once settled.
        def claim(b=business, based=8, lease=600, limit=50, item=source):
            return sql(f"select claim_attention_reading('{b}','{item}','{fp}','{UUID(int=based)}','attention-understanding-2','{ph}',{lease},{limit})", "service_role")
        def finish(final, based=8):
            return sql(f"select finish_attention_reading('{business}','{source}','{fp}','{UUID(int=based)}','attention-understanding-2','{ph}',{final})", "service_role")
        check("the first worker takes the situation", claim() == "t")
        check("a second worker cannot while the lease holds", claim() == "f")
        finish("false")
        check("after a retryable failure one retry is allowed", claim() == "t")
        finish("false")
        check("never a third attempt", claim() == "f")
        check("a final outcome closes the situation", claim(based=9) == "t" and finish("true", 9) == "" and claim(based=9) == "f")
        check("a newer message is a new situation", claim(based=10) == "t")
        check("another business claims its own situation", claim(b=other) == "t")
        check("an expired lease is taken over once", claim(based=11, lease=30) == "t" and sql(
            f"update business_attention_reading_claims set leased_until = now() - interval '1 second' where based_on='{UUID(int=11)}'") == "" and claim(based=11) == "t")
        check("a lease outside its bounds is refused", "invalid_lease" in claim(based=12, lease=5))
        check("a malformed source is refused", "violates check" in sql(
            f"select claim_attention_reading('{business}','metric:x','{fp}','{UUID(int=13)}','c','{ph}',600,50)", "service_role"))
        check("a daily limit outside its bounds is refused", "invalid_daily_limit" in claim(based=15, limit=0))

        # The day's limit counts every attempt of the business, whoever runs, and holds under concurrent runs.
        third = str(UUID(int=6))
        sql(f"insert into businesses values ('{third}','c')")
        check("five situations a day, then no more", [claim(b=third, based=100 + i, limit=5) for i in range(6)] == ["t"] * 5 + ["f"])
        fourth = str(UUID(int=16))
        sql(f"insert into businesses values ('{fourth}','d')")
        check("a retry counts as a reading", claim(b=fourth, based=200, limit=2, lease=30) == "t" and sql(
            f"update business_attention_reading_claims set leased_until = now() - interval '1 second' where business_id='{fourth}'") == ""
            and claim(b=fourth, based=200, limit=2) == "t" and claim(b=fourth, based=201, limit=2) == "f")
        fifth = str(UUID(int=17))
        sql(f"insert into businesses values ('{fifth}','e')")
        with ThreadPoolExecutor(max_workers=12) as pool:
            results = list(pool.map(lambda i: claim(b=fifth, based=300 + i % 6, limit=5), range(12)))
        check("twelve concurrent claims over six situations: five taken, each at most once",
              results.count("t") == 5 and sql(f"select count(*), max(attempts) from business_attention_reading_claims where business_id='{fifth}'") == "5|1")
        check("yesterday's readings do not use today's room", sql(
            f"update business_attention_reading_claims set created_at = now() - interval '2 days' where business_id='{third}'") == "" and claim(b=third, based=110, limit=5) == "t")
        check("owners and anonymous cannot claim or finish",
              all("permission denied" in sql(f"select claim_attention_reading('{business}','{source}','{fp}','{UUID(int=14)}','c','{ph}',600,5)", role) for role in ("authenticated", "anon"))
              and "permission denied" in sql(f"select finish_attention_reading('{business}','{source}','{fp}','{UUID(int=8)}','c','{ph}',true)", "authenticated"))
        check("owners cannot read claims", "permission denied" in sql("select count(*) from business_attention_reading_claims", "authenticated"))
        check("a deleted business takes its claims", sql(f"delete from businesses where id='{other}'; select count(*) from business_attention_reading_claims where business_id='{other}'") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
