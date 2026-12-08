"""Run the Phase 3 discovery migration in a private, disposable PostgreSQL cluster and check its rules.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-attention-findings-sql.py"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261210120000_attention_findings.sql"
# P3-R2, additive: applied after the original, as production gets it.
refinement = root / "supabase/migrations/20261211120000_attention_findings_refinement.sql"
business, other, admin, owner = [str(UUID(int=i)) for i in range(1, 5)]
k = [str(UUID(int=100 + i)) for i in range(10)]
ph = "a" * 64
week, next_week = "2026-12-07", "2026-12-14"
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


def finding(level="pattern", customers=(k[0], k[1]), link=None, **extra):
    row = {"link": link, "linked_by": "evidence" if link else "new", "level": level, "statement": "Disa klientë thonë diçka.", "consequence": "normal",
           "because": None, "would_contradict": None, "test": None, "recommendation": None, "knowledge_relation": None, "knowledge_refs": [],
           "context_scope": None, "evidence": [{"message_id": "m", "conversation_id": "c", "customer_id": c, "at": "2026-12-01T00:00:00Z", "quote": "q"} for c in customers],
           "contradicting": [], "customers": list(customers), "newest_support_at": "2026-12-01T00:00:00Z", "verifier": {"supports": len(customers), "contradicts": 0, "unrelated": 0}}
    row.update(extra)
    return row


with tempfile.TemporaryDirectory(prefix="findings-", dir="/tmp") as directory:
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
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "grant select, update on businesses to authenticated, service_role;")
        assert not setup.startswith("ERROR"), setup
        applied = sql(migration.read_text())
        assert not applied.startswith("ERROR"), applied
        check("the migration applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("the refinement applies on top, twice", not sql(refinement.read_text()).startswith("ERROR") and not sql(refinement.read_text()).startswith("ERROR"))
        sql(f"insert into businesses values ('{business}','a'),('{other}','b'); insert into platform_admins values ('{admin}');")

        # The switch: off by default, changed only through the admin function, recorded when it changes.
        check("off by default", sql(f"select attention_findings from businesses where id='{business}'") == "f")
        check("an owner cannot switch it on", "requires_admin_rpc" in sql(f"update businesses set attention_findings=true where id='{business}'", "authenticated"))
        check("the service role cannot switch it on directly", "requires_admin_rpc" in sql(f"update businesses set attention_findings=true where id='{business}'", "service_role"))
        check("other columns stay writable", not sql(f"update businesses set name='c' where id='{business}'", "authenticated").startswith("ERROR"))
        check("a non-admin cannot use the function", "unauthorized" in sql(f"select set_attention_findings('{business}','{owner}',true)", "service_role"))
        check("owners and anonymous cannot call the function",
              all("permission denied" in sql(f"select set_attention_findings('{business}','{admin}',true)", role) for role in ("authenticated", "anon")))

        def claim(b=business, w=week, lease=900, prompt=ph):
            return sql(f"select claim_attention_findings_run('{b}','{w}','attention-findings-1','{prompt}',{lease})", "service_role")
        check("no run while the switch is off", claim() == "")
        check("an admin switches it on", sql(f"select set_attention_findings('{business}','{admin}',true)", "service_role") == "t")
        check("only that business", sql(f"select attention_findings from businesses where id='{other}'") == "f")
        check("the change is recorded once, as a system event",
              sql(f"select set_attention_findings('{business}','{admin}',true)", "service_role") == "t"
              and sql("select string_agg(agent||'/'||capability||'/'||point||'/'||reason, ';') from capability_events") == "system/system.attention_findings/configured/on")
        check("an unknown business is refused", "unknown_business" in sql(f"select set_attention_findings('{UUID(int=99)}','{admin}',true)", "service_role"))

        # Runs: one per business and week, one worker at a time, one retry after an unfinished or retryable attempt.
        check("a week must start on a Monday", "violates check" in claim(w="2026-12-08"))
        run = claim()
        check("the first claim gets a run", len(run) == 36)
        check("a second worker gets nothing while the first holds it", claim() == "")
        sql(f"update business_attention_finding_runs set leased_until = now() - interval '1 second' where id='{run}'")
        check("an unfinished run whose lease ran out is retried once, same run", claim() == run
              and sql(f"select attempts from business_attention_finding_runs where id='{run}'") == "2")
        sql(f"update business_attention_finding_runs set leased_until = now() - interval '1 second' where id='{run}'")
        check("never a third attempt", claim() == "")

        def finish(r, status, findings=(), failure="NULL", b=business, **extra):
            summary = json.dumps({"window_from": "2026-11-23T00:00:00Z", "window_to": "2026-12-07T00:00:00Z", "customers": 20, "conversations": 20,
                                  "customer_messages": 25, "coverage": 1, "dropped": {"below_support": 2}, **extra})
            return sql(f"select finish_attention_findings_run('{b}','{r}','{status}',{failure},'{summary}'::jsonb,'{json.dumps(list(findings))}'::jsonb)", "service_role")
        check("findings need a non-empty list and the reverse", "status_mismatch" in finish(run, "findings") and "status_mismatch" in finish(run, "none", [finding()]))
        check("an unknown status is refused", "invalid_status" in finish(run, "resolved"))
        check("a run ends with its findings in one step", finish(run, "findings", [finding(), finding("hypothesis", (k[5],), consequence="safety", would_contradict="w", test="t")]) == "2"
              and sql(f"select status||'/'||customers||'/'||coverage||'/'||(dropped->>'below_support') from business_attention_finding_runs where id='{run}'") == "findings/20/1.000/2")
        check("a finished run cannot be finished again", "run_not_running" in finish(run, "none"))
        check("a done run is not claimed again", claim() == "")
        first = sql(f"select id from business_attention_findings where business_id='{business}' and level='pattern'")

        # A finding seen again keeps its id: new customers are added, the observation counted once per run.
        run2 = claim(w=next_week)
        check("the next week gets a new run", len(run2) == 36 and run2 != run)
        check("a link to a finding of another level is refused and nothing is stored",
              "invalid_link" in finish(run2, "findings", [finding("association", link=first)])
              and sql(f"select status from business_attention_finding_runs where id='{run2}'") == "running"
              and sql(f"select count(*) from business_attention_findings where business_id='{business}'") == "2")
        check("a repeat updates the finding", finish(run2, "findings", [finding(customers=(k[1], k[2], k[3]), link=first, linked_by="meaning")]) == "1"
              and sql(f"select times_observed||'/'||cardinality(customers)||'/'||linked_by||'/'||(first_run_id='{run}')||'/'||(last_run_id='{run2}') from business_attention_findings where id='{first}'") == "2/4/meaning/true/true")
        check("no new finding was added for the repeat", sql(f"select count(*) from business_attention_findings where business_id='{business}'") == "2")

        # Isolation: a run, a link or a finding of one business never touches another's.
        sql(f"select set_attention_findings('{other}','{admin}',true)", "service_role")
        foreign = claim(b=other)
        check("another business's run cannot be finished as this one's", "run_not_running" in finish(foreign, "none", b=business))
        check("a link to another business's finding is refused", "invalid_link" in finish(foreign, "findings", [finding(link=first)], b=other))
        check("owners and anonymous cannot claim, finish or read",
              all("permission denied" in sql(f"select claim_attention_findings_run('{business}','{week}','p','{ph}',900)", role) for role in ("authenticated", "anon"))
              and "permission denied" in sql(f"select finish_attention_findings_run('{business}','{run}','none',NULL,'{{}}'::jsonb,'[]'::jsonb)", "authenticated")
              and all("permission denied" in sql(f"select count(*) from {table}", "authenticated")
                      for table in ("business_attention_findings", "business_attention_finding_runs")))

        # Level discipline holds in storage too, whatever the caller sends.
        run3 = claim(w="2026-12-21")
        check("an association cannot carry a recommendation", "violates check" in finish(run3, "findings", [finding("association", recommendation="Bëj diçka")]))
        check("a hypothesis needs what would contradict it and a test", "violates check" in finish(run3, "findings", [finding("hypothesis", would_contradict="w")]))
        check("a cause outside a hypothesis is refused", "violates check" in finish(run3, "findings", [finding(because="sepse")]))
        check("safety only on a hypothesis", "violates check" in finish(run3, "findings", [finding(consequence="safety")]))
        check("covered or contradicted need a record, not_covered none",
              "violates check" in finish(run3, "findings", [finding(knowledge_relation="covered")])
              and "violates check" in finish(run3, "findings", [finding(knowledge_relation="not_covered", knowledge_refs=["knowledge:x"])]))
        check("an unknown relation is refused", "violates check" in finish(run3, "findings", [finding(knowledge_relation="maybe")]))
        check("a finding needs evidence", "violates check" in finish(run3, "findings", [finding(evidence=[])]))
        check("too little data is recorded as unobserved, with no findings", finish(run3, "unobserved") == "0"
              and sql(f"select status from business_attention_finding_runs where id='{run3}'") == "unobserved")

        # Failures: a retryable one is tried once more; one a retry cannot change is final.
        run4 = claim(w="2026-12-28")
        finish(run4, "failed", failure="'timeout'")
        check("a timed-out run is retried once", claim(w="2026-12-28") == run4)
        finish(run4, "failed", failure="'timeout'")
        check("but not twice", claim(w="2026-12-28") == "")
        run5 = claim(w="2027-01-04")
        finish(run5, "failed", failure="'budget_exhausted'")
        check("a budget refusal is final for that week", claim(w="2027-01-04") == "")
        check("a failure needs its code", "violates check" in sql(f"update business_attention_finding_runs set failure=null where id='{run5}'"))

        # P3-R2: a relation names its aspect; a run keeps its context state and at most one consolidated note.
        run6 = claim(w="2027-02-01")
        check("a relation needs its aspect", "violates check" in finish(run6, "findings", [finding(knowledge_relation="covered", knowledge_refs=["knowledge:x"])]))
        check("an offering cannot be 'contradicted', an experience cannot be 'not_covered'",
              "violates check" in finish(run6, "findings", [finding(record_aspect="offering", knowledge_relation="contradicted", knowledge_refs=["product:p"])])
              and "violates check" in finish(run6, "findings", [finding(record_aspect="experience", knowledge_relation="not_covered")]))
        check("a knowledge 'not_covered' still cites no record", "violates check" in finish(run6, "findings",
              [finding(record_aspect="knowledge", knowledge_relation="not_covered", knowledge_refs=["knowledge:x"])]))
        check("an unknown context state is refused", "violates check" in finish(run6, "none", context_state="maybe"))
        note = {"state": "empty", "topics": ["Kthimet"], "customers": 6}
        check("an offering not covered cites the record that lacks it; the context and the note are stored",
              finish(run6, "findings", [finding(record_aspect="offering", knowledge_relation="not_covered", knowledge_refs=["product:p"])],
                     context_state="empty", knowledge_note=note) == "1"
              and sql(f"select context_state||'/'||(knowledge_note->>'customers') from business_attention_finding_runs where id='{run6}'") == "empty/6"
              and sql(f"select record_aspect from business_attention_findings where last_run_id='{run6}'") == "offering")

        # Concurrency: twelve workers asking for the same week at once get one run between them.
        with ThreadPoolExecutor(max_workers=12) as pool:
            claims = list(pool.map(lambda _: claim(w="2027-01-11"), range(12)))
        check("concurrent claims for one week give exactly one run", len([c for c in claims if len(c) == 36]) == 1)
        check("switching it off stops new runs", sql(f"select set_attention_findings('{business}','{admin}',false)", "service_role") == "f" and claim(w="2027-01-18") == "")
        check("a deleted business takes its runs and findings",
              sql(f"delete from businesses where id='{business}'; select count(*) from business_attention_findings where business_id='{business}'") == "0"
              and sql(f"select count(*) from business_attention_finding_runs where business_id='{business}'") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
