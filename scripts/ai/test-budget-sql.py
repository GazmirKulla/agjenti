"""Run the AI budget migration in a private, disposable PostgreSQL cluster with concurrent sessions.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-budget-sql.py"""
import concurrent.futures
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261208120000_ai_budget.sql"
business, other = [str(UUID(int=i)) for i in range(1, 3)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="budget-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None, fail=True):
            prefix = f"set role {role};\n" if role else ""
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            if fail and result.returncode:
                raise RuntimeError(result.stderr)
            return result.stdout.strip() if not result.returncode else "ERROR:" + result.stderr.strip()

        sql("create role authenticated; create role anon; create role service_role bypassrls; create table businesses(id uuid primary key);")
        sql(migration.read_text())
        sql(f"insert into businesses values ('{business}'),('{other}');")
        reserve = lambda b, estimate, limit=100, ttl=120: json.loads(sql(f"select reserve_ai_budget('{b}','attention.understand',{estimate},{limit},{ttl})", "service_role"))

        # 40 concurrent sessions each reserve 10 under a limit of 100: exactly 10 succeed, never more.
        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
            results = list(pool.map(lambda _: reserve(business, 10), range(40)))
        granted = [r for r in results if r["ok"]]
        check("concurrent reservations never exceed the limit", len(granted) == 10)
        check("refusals say the budget is exhausted", all(r["reason"] == "exhausted" for r in results if not r["ok"]))

        # Serialization, deterministically: while one transaction holds a reservation open, a second waits for it
        # instead of reading the same remaining budget.
        import threading, time
        holder = threading.Thread(target=lambda: sql(f"begin; select reserve_ai_budget('{other}','attention.hold',1,100); select pg_sleep(1.5); commit;", "service_role"))
        holder.start(); time.sleep(0.4)
        started = time.monotonic()
        sql(f"select reserve_ai_budget('{other}','attention.hold',1,100)", "service_role")
        waited = time.monotonic() - started
        holder.join()
        check(f"a second reservation waits for the first (waited {waited:.2f}s)", waited > 0.8)

        # Settling at the measured cost frees the difference; a second settle is refused.
        first = granted[0]["reservation"]
        check("settle at actual cost", sql(f"select settle_ai_budget('{first}','{business}',3)", "service_role") == "t")
        check("settle happens once", sql(f"select settle_ai_budget('{first}','{business}',1)", "service_role") == "f")
        check("freed room can be reserved", reserve(business, 7)["ok"] and not reserve(business, 1)["ok"])

        # Release returns a hold for a call that was never sent.
        second = granted[1]["reservation"]
        check("release of an unsent call", sql(f"select release_ai_budget('{second}','{business}')", "service_role") == "t")
        check("released room can be reserved", reserve(business, 10)["ok"])

        # Tenant isolation: another business can neither close this reservation nor share its budget.
        third = granted[2]["reservation"]
        check("another business cannot settle it", sql(f"select settle_ai_budget('{third}','{other}',0)", "service_role") == "f")
        check("another business cannot release it", sql(f"select release_ai_budget('{third}','{other}')", "service_role") == "f")
        check("budgets are per business", reserve(other, 100)["ok"])  # attention.hold above is another scope

        # Expiry: an open reservation past its time is marked expired and still charged at its estimate.
        sql(f"update ai_budget_reservations set expires_at = now() - interval '1 second' where id = '{third}'")
        check("expired hold still counts", not reserve(business, 1)["ok"])
        check("it is marked expired", sql(f"select status from ai_budget_reservations where id = '{third}'") == "expired")
        check("a late settle corrects it", sql(f"select settle_ai_budget('{third}','{business}',0)", "service_role") == "t" and reserve(business, 10)["ok"])

        # Overrides replace the default limit for one business and scope.
        sql(f"insert into ai_budget_overrides values ('{business}','attention.understand',1000)")
        check("override raises the limit", reserve(business, 500)["ok"])

        # Invalid input and unknown businesses fail instead of reserving.
        check("non-positive estimate fails", sql(f"select reserve_ai_budget('{business}','attention.understand',0,100)", "service_role", fail=False).startswith("ERROR"))
        check("unknown business fails", sql("select reserve_ai_budget('00000000-0000-0000-0000-0000000000ff','attention.understand',1,100)", "service_role", fail=False).startswith("ERROR"))

        # Grants: only the service role reaches the functions and tables.
        for role in ("anon", "authenticated"):
            check(f"{role} cannot reserve", sql(f"select reserve_ai_budget('{business}','attention.understand',1,100)", role, fail=False).startswith("ERROR"))
            check(f"{role} cannot read reservations", sql("select count(*) from ai_budget_reservations", role, fail=False).startswith("ERROR"))
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=True, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
