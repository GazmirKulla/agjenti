"""Run the Phase 6 learning migration (on top of Phases 4 and 5) in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-learning-adaptation-sql.py"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

root = Path(__file__).resolve().parents[2]
earlier = ["20261213120000_proactive_actions.sql", "20261214120000_action_outcomes.sql", "20261214130000_proactive_privileges.sql"]
migration = root / "supabase/migrations/20261215120000_learning_adaptation.sql"
business, other, owner, admin, finding, reading, entry = [str(UUID(int=i)) for i in range(1, 8)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="learning-", dir="/tmp") as directory:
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
                    "create table businesses(id uuid primary key, name text); create table platform_admins(user_id uuid primary key);"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "create table business_attention_findings(id uuid primary key, business_id uuid);"
                    "create table business_attention_understandings(id uuid primary key, business_id uuid);"
                    "create table knowledge_requests(id uuid primary key default gen_random_uuid(), business_id uuid not null references businesses(id) on delete cascade,"
                    " question text not null, status text not null default 'open', scope text, knowledge_entry_id uuid, answer text, answered_by uuid,"
                    " resolved_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now());"
                    "grant select, update on businesses to authenticated, service_role;"
                    f"insert into businesses(id, name) values ('{business}','a'),('{other}','b'); insert into platform_admins values ('{admin}');"
                    f"insert into business_attention_findings values ('{finding}','{business}'); insert into business_attention_understandings values ('{reading}','{business}');")
        assert not setup.startswith("ERROR"), setup
        for name in earlier:
            out = sql((root / "supabase/migrations" / name).read_text())
            assert not out.startswith("ERROR"), (name, out)
        sql(f"update businesses set proactive_actions = true where id = '{business}'")
        flags_before = sql("select string_agg(id::text || ':' || proactive_actions, ',' order by id) from businesses")
        outcomes_before = sql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name='business_action_outcomes'")
        check("the migration applies", not sql(migration.read_text()).startswith("ERROR"))
        check("it applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("existing flags are unchanged and the new switches are off",
              sql("select string_agg(id::text || ':' || proactive_actions, ',' order by id) from businesses") == flags_before
              and sql("select count(*) from businesses where action_continuations or learning_reflection") == "0")
        check("the Phase 5 table is unchanged", sql("select string_agg(column_name, ',' order by column_name) from information_schema.columns where table_name='business_action_outcomes'") == outcomes_before)
        check("existing proposals keep their source kinds, and 'learning' is now allowed",
              "learning" in sql("select pg_get_constraintdef(oid) from pg_constraint where conname='business_proposed_actions_source_kind_check'"))

        # Switches.
        check("the server key cannot turn a switch on directly", "learning_features_require_admin_rpc" in sql(f"update businesses set action_continuations = true where id = '{business}'", "service_role"))
        check("only a platform admin turns it on, through the function, with an event",
              "unauthorized" in sql(f"select set_learning_feature('{business}','{owner}','action_continuations',true)", "service_role")
              and sql(f"select set_learning_feature('{business}','{admin}','action_continuations',true)", "service_role") == "t"
              and sql("select count(*) from capability_events where capability='system.learning_features' and reason='action_continuations:on'") == "1")
        check("an unknown feature is refused", "invalid_choice" in sql(f"select set_learning_feature('{business}','{admin}','proactive_actions',false)", "service_role"))

        def ask(source=finding, kind="finding", question="Sa ditë keni për kthim?", request="null", biz=business, role="service_role"):
            q = "null" if question is None else "'" + question.replace("'", "''") + "'"
            r = request if request == "null" else f"'{request}'"
            out = sql(f"select ask_owner_for_action('{biz}','{owner}','{kind}','{source}',{q},{r})", role)
            return out if out.startswith("ERROR") else json.loads(out)

        check("asking is refused while the switch is off", "continuations_disabled" in str(ask(biz=other)))
        first = ask()
        check("asking creates an open question and a waiting continuation",
              first["created"] and first["requestCreated"] and sql(f"select status from knowledge_requests where id='{first['requestId']}'") == "open"
              and sql(f"select state from knowledge_request_continuations where id='{first['continuationId']}'") == "waiting")
        again = ask(question="Tjetër pyetje?")
        check("asking again for the same recommendation returns the waiting one", again["continuationId"] == first["continuationId"] and not again["created"]
              and sql("select count(*) from knowledge_requests") == "1")
        check("an unknown or foreign source is refused", "unknown_source" in str(ask(source=str(UUID(int=99)))))
        second = ask(source=reading, kind="reading", question=None, request=first["requestId"])
        check("an offered open question is reused instead of asked twice", second["requestId"] == first["requestId"] and not second["requestCreated"])
        sql(f"insert into business_attention_findings values ('{UUID(int=30)}','{business}')")
        check("an empty new question is refused (a request that is not open is not reused)",
              "invalid_continuation" in str(ask(source=str(UUID(int=30)), question="  ", request=str(UUID(int=98)))))
        sql(f"delete from business_attention_findings where id='{UUID(int=30)}'")
        check("owners and anonymous cannot ask, read or claim",
              all("permission denied" in str(ask(role=r)) and "permission denied" in sql("select count(*) from knowledge_request_continuations", r) for r in ("authenticated", "anon")))
        check("the server key reads continuations but cannot write them directly",
              sql("select count(*) from knowledge_request_continuations", "service_role") == "2"
              and "permission denied" in sql("update knowledge_request_continuations set state='ready'", "service_role")
              and "permission denied" in sql("delete from knowledge_request_continuations", "service_role"))

        def claim(limit=5, lease=30, maximum=3, biz=business):
            out = sql(f"select coalesce(json_agg(json_build_object('id', id, 'attempts', attempts)), '[]') from claim_action_continuations('{biz}',{limit},{lease},{maximum})", "service_role")
            return out if out.startswith("ERROR") else json.loads(out)

        check("nothing is claimed while the question is open", claim() == [])
        sql(f"insert into knowledge_requests(business_id, question) values ('{business}', 'Pyetje tjetër') ")
        # The answer path (apply_agent_configuration_change) sets status, scope and the entry in one update; the trigger follows.
        sql(f"update knowledge_requests set status='answered', scope='business', knowledge_entry_id='{entry}' where id='{first['requestId']}'")
        check("an answer as business knowledge makes both waiting continuations ready, in the same transaction",
              sql(f"select string_agg(state, ',') from knowledge_request_continuations where request_id='{first['requestId']}'") == "ready,ready")
        claimed = claim(limit=1)
        check("a claim takes one at a time, with attempt 1", len(claimed) == 1 and claimed[0]["attempts"] == 1)
        cid = claimed[0]["id"]
        def finish(result, attempt=1, cid=cid, maximum=3):
            return sql(f"select finish_action_continuation('{business}','{cid}',{attempt},'{json.dumps(result)}',{maximum})", "service_role")
        check("resumed is refused without the stored proposal", "result_not_stored" in finish({"status": "resumed", "actionId": str(UUID(int=77))}))
        h = "a" * 64
        src = sql(f"select source_kind || ':' || source_id from knowledge_request_continuations where id='{cid}'").split(":")
        action = sql("insert into business_proposed_actions(business_id,source_kind,source_id,requested_by,operation,input,preview,preview_hash,rationale,basis,prompt_hash,expires_at,continuation_id)"
                     f" values ('{business}','{src[0]}','{src[1]}','{owner}','knowledge.save','{{\"id\":1}}','{{\"after\":1}}','{h}','arsye','{{knowledge:x}}','{h}',now()+interval '7 days','{cid}') returning id", "service_role")
        check("a stale attempt changes nothing", finish({"status": "resumed", "actionId": action}, attempt=2) == "stale"
              and sql(f"select state from knowledge_request_continuations where id='{cid}'") == "resuming")
        check("resumed with its stored proposal", finish({"status": "resumed", "actionId": action}) == "resumed"
              and sql(f"select result_action_id::text || ':' || result_code from knowledge_request_continuations where id='{cid}'") == f"{action}:proposed")
        check("finishing the same attempt again is idempotent", finish({"status": "concluded", "code": "no_action"}) == "resumed")

        rest = claim()
        rid = rest[0]["id"]
        check("a retry waits with backoff and is not claimed again at once",
              finish({"status": "retry", "code": "timeout"}, cid=rid) == "ready" and claim() == []
              and sql(f"select next_attempt_at > now() + interval '4 minutes' from knowledge_request_continuations where id='{rid}'") == "t")
        # The test moves time forward as the owner of the cluster.
        sql(f"update knowledge_request_continuations set next_attempt_at = now() - interval '1 second' where id='{rid}'")
        second_claim = claim()
        check("due again: claimed with attempt 2", second_claim and second_claim[0]["attempts"] == 2)
        sql(f"update knowledge_request_continuations set leased_until = now() - interval '1 second' where id='{rid}'")
        third = claim()
        check("a lease that ran out is claimed again (the request ended)", third and third[0]["attempts"] == 3)
        check("past the attempts a retry fails with its cause", finish({"status": "retry", "code": "timeout"}, attempt=3, cid=rid) == "failed"
              and sql(f"select state || ':' || result_code || ':' || (resolved_at is not null) from knowledge_request_continuations where id='{rid}'") == "failed:timeout:true")

        # Customer-only answers and dismissals.
        sql(f"update businesses set proactive_actions = true where id = '{other}'")
        sql(f"select set_learning_feature('{other}','{admin}','action_continuations',true)")
        sql(f"insert into business_attention_findings values ('{UUID(int=20)}','{other}'), ('{UUID(int=21)}','{other}')")
        a = ask(source=str(UUID(int=20)), biz=other, question="A punoni të dielën?")
        b = ask(source=str(UUID(int=21)), biz=other, question="A keni parking?")
        sql(f"update knowledge_requests set status='answered', scope='customer' where id='{a['requestId']}'; update knowledge_requests set status='dismissed' where id='{b['requestId']}'")
        check("an answer only for the customers who asked is not business knowledge (superseded)",
              sql(f"select state || ':' || result_code from knowledge_request_continuations where id='{a['continuationId']}'") == "superseded:answered_for_customers")
        check("a dismissal cancels", sql(f"select state || ':' || result_code from knowledge_request_continuations where id='{b['continuationId']}'") == "cancelled:dismissed")
        check("claims never cross businesses", claim(biz=other) == [])

        with ThreadPoolExecutor(max_workers=8) as pool:
            sql(f"insert into business_attention_findings select gen_random_uuid(), '{business}' from generate_series(1, 6)")
            ids = sql(f"select string_agg(id::text, ',') from business_attention_findings where business_id='{business}' and id not in ('{finding}')").split(",")
            for source in ids: ask(source=source, question="Pyetje?")
            sql(f"update knowledge_requests set status='answered', scope='business', knowledge_entry_id='{entry}' where status='open' and business_id='{business}'")
            results = list(pool.map(lambda _: claim(limit=2, lease=60, maximum=5), range(8)))
        taken = [c["id"] for r in results if isinstance(r, list) for c in r]
        check("concurrent claims never take the same continuation twice", len(taken) == len(set(taken)) and len(taken) >= 6)

        # Reflection.
        check("no run is claimed while reflection is off", sql("select count(*) from claim_learning_runs('2026-12-07', 5, 600)", "service_role") == "0")
        sql(f"select set_learning_feature('{business}','{admin}','learning_reflection',true)")
        run = sql("select id || ':' || attempts from claim_learning_runs('2026-12-07', 5, 600)", "service_role").split(":")
        check("one run per business and week", len(run) == 2 and run[1] == "1" and sql("select count(*) from claim_learning_runs('2026-12-07', 5, 600)", "service_role") == "0")
        sig = lambda c: c * 64
        note = lambda kind, s, change=None, evidence=("action:a1",): {"kind": kind, "statement": "Shënim.", "evidence": list(evidence), "uncertainty": None, "change": change, "signature": sig(s)}
        def finish_run(result, attempt=1, rid=run[0]):
            return sql(f"select finish_learning_run('{business}','{rid}',{attempt},'{json.dumps(result)}')", "service_role")
        check("a note with a malformed evidence ref is refused and nothing is stored",
              "check" in finish_run({"status": "done", "notes": [note("fact", "1", evidence=("Klienti tha",))]}).lower() and sql("select count(*) from business_learning_notes") == "0")
        check("a proposed change without its change is refused", "check" in finish_run({"status": "done", "notes": [note("proposed_change", "1")]}).lower())
        done = finish_run({"status": "done", "factsHash": "c" * 64, "promptHash": "d" * 64,
                           "notes": [note("fact", "1"), note("proposed_change", "2", {"operation": "knowledge.save", "input": {"id": entry, "is_active": False}}, ("knowledge:k1",))]})
        check("a run stores its notes once", done == "done" and sql("select count(*) from business_learning_notes where state='open'") == "2" and finish_run({"status": "done", "notes": []}) == "stale")
        sql(f"update business_learning_runs set status='running', week='2026-12-14', leased_until=null where id='{run[0]}'")
        nxt = sql("select id from claim_learning_runs('2026-12-21', 5, 600)", "service_role")
        check("a later run keeps a restated note and supersedes the rest",
              finish_run({"status": "done", "factsHash": "e" * 64, "promptHash": "d" * 64, "notes": [note("fact", "1")]}, rid=nxt) == "done"
              and sql("select string_agg(kind || ':' || state, ',' order by kind) from business_learning_notes") == "fact:open,proposed_change:superseded")
        noteid = sql("select id from business_learning_notes where state='open'")
        changeid = sql("select id from business_learning_notes where kind='proposed_change'")
        def decide(nid, decision, action="null"):
            a = action if action == "null" else f"'{action}'"
            return sql(f"select decide_learning_note('{business}','{nid}','{owner}','{decision}',{a})", "service_role")
        check("a fact cannot be accepted, only dismissed", "invalid_decision" in decide(noteid, "accept") and decide(noteid, "dismiss") == "dismissed" and decide(noteid, "accept") == "dismissed")
        sql(f"update business_learning_notes set state='open' where id='{changeid}'")
        check("accepting a change requires its stored proposal", "result_not_stored" in decide(changeid, "accept", action))
        learn = sql("insert into business_proposed_actions(business_id,source_kind,source_id,requested_by,operation,input,preview,preview_hash,rationale,basis,prompt_hash,expires_at,learning_note_id)"
                    f" values ('{business}','learning','{changeid}','{owner}','knowledge.save','{{\"id\":1}}','{{\"after\":1}}','{h}','arsye','{{knowledge:x}}','{h}',now()+interval '7 days','{changeid}') returning id", "service_role")
        check("a proposal from a learning note is stored and accepts the note", not learn.startswith("ERROR") and decide(changeid, "accept", learn) == "accepted")
        check("notes and runs are readable by the server key only, never written directly",
              "permission denied" in sql("update business_learning_notes set state='open'", "service_role")
              and "permission denied" in sql("insert into business_learning_runs(business_id, week) values (gen_random_uuid(), '2026-01-05')", "service_role")
              and all("permission denied" in sql("select count(*) from business_learning_notes", r) for r in ("authenticated", "anon")))
        check("functions are closed to owners and anonymous",
              all("permission denied" in sql("select count(*) from claim_learning_runs('2026-12-07', 1, 60)", r) for r in ("authenticated", "anon"))
              and "permission denied" in sql(f"select set_learning_feature('{business}','{admin}','learning_reflection',false)", "authenticated"))
        check("row level security is on for every new table",
              sql("select bool_and(relrowsecurity) from pg_class where relname in ('knowledge_request_continuations','business_learning_runs','business_learning_notes')") == "t")
        check("deleting a business takes all of it", sql(f"delete from businesses where id='{business}'; select (select count(*) from knowledge_request_continuations where business_id='{business}') + (select count(*) from business_learning_notes)") == "0")
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=False, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"{len(checks) - len(failed)}/{len(checks)} passed")
raise SystemExit(1 if failed else 0)
