"""Run the Instagram references migration in a private, disposable PostgreSQL cluster.
Usage: LC_ALL=en_US.UTF-8 python3 scripts/ai/test-instagram-references-sql.py"""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import UUID

root = Path(__file__).resolve().parents[2]
migration = root / "supabase/migrations/20261216120000_instagram_references.sql"
backfill = (root / "supabase/backfills/20261216_conversation_referrals.sql").read_text()


def backfill_apply():
    """The backfill's documented apply form: its candidates, then the commented insert in place of the dry-run select."""
    head = backfill.split("-- APPLY")[0]
    lines = backfill.split("-- APPLY")[1].splitlines()[1:]
    insert = [line[3:] for line in lines if line.startswith("-- ")]
    return head + "\n".join(insert)
business, other, admin, member, connection, conversation, message, other_connection, other_conversation, other_message, staff_message, second_conversation = [str(UUID(int=i)) for i in range(1, 13)]
checks = []


def binary(name):
    return str(Path(os.environ["POSTGRES_BIN"]) / name) if "POSTGRES_BIN" in os.environ else shutil.which(name) or name


def check(name, condition):
    checks.append((name, bool(condition)))
    print(("ok   " if condition else "FAIL ") + name)


with tempfile.TemporaryDirectory(prefix="references-", dir="/tmp") as directory:
    data = Path(directory) / "data"
    subprocess.run([binary("initdb"), "-D", data, "-A", "trust", "--no-locale", "--encoding=UTF8"], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([binary("pg_ctl"), "-D", data, "-l", Path(directory) / "log", "-o", f"-h '' -k {directory}", "start"], check=True, stdout=subprocess.DEVNULL)
    try:
        def sql(statement, role=None, claims=None):
            prefix = (f"set role {role};\n" if role else "") + (f"select set_config('test.user','{claims}',false);\n" if claims else "")
            result = subprocess.run([binary("psql"), "-XqAt", "-h", directory, "-p", "5432", "-d", "postgres", "-U", os.environ["USER"],
                                     "-v", "ON_ERROR_STOP=1"], input=prefix + statement, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            out = result.stdout.strip().splitlines()
            return (out[-1] if out else "") if not result.returncode else "ERROR:" + result.stderr.strip()

        setup = sql("create role authenticated; create role anon; create role service_role bypassrls;"
                    "alter default privileges in schema public grant all on tables to service_role;"
                    "create table businesses(id uuid primary key, name text, proactive_actions boolean not null default false);"
                    "create table platform_admins(user_id uuid primary key);"
                    "create table business_members(business_id uuid, user_id uuid);"
                    "create function is_business_member(b uuid) returns boolean language sql stable security definer as"
                    " $$ select exists(select 1 from business_members where business_id=b and user_id::text=current_setting('test.user',true)) $$;"
                    "grant execute on function is_business_member(uuid) to authenticated;"
                    "create table capability_events(business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text);"
                    "create table instagram_connections(id uuid primary key, business_id uuid references businesses(id));"
                    "create table conversations(id uuid primary key, business_id uuid references businesses(id), instagram_connection_id uuid, instagram_participant_id text,"
                    " unique (business_id, id));"
                    "create table messages(id uuid primary key, business_id uuid, conversation_id uuid references conversations(id) on delete cascade,"
                    " instagram_connection_id uuid, direction text, source text, external_message_id text, created_at timestamptz default now());"
                    "create table workflow_inbound_queue(id bigserial primary key, business_id uuid, connection_id uuid, participant_id text, channel text,"
                    " operation_kind text, payload jsonb, batch_payloads jsonb);"
                    "grant select, update on businesses to authenticated, service_role;"
                    f"insert into businesses(id, name, proactive_actions) values ('{business}','a',true),('{other}','b',false);"
                    f"insert into platform_admins values ('{admin}'); insert into business_members values ('{business}','{member}');"
                    f"insert into instagram_connections values ('{connection}','{business}'),('{other_connection}','{other}');"
                    f"insert into conversations values ('{conversation}','{business}','{connection}','p1'),('{second_conversation}','{business}','{connection}','p2'),"
                    f"('{other_conversation}','{other}','{other_connection}','p1');"
                    f"insert into messages values ('{message}','{business}','{conversation}','{connection}','inbound','customer'),"
                    f"('{other_message}','{other}','{other_conversation}','{other_connection}','inbound','customer'),"
                    f"('{staff_message}','{business}','{conversation}','{connection}','outbound','staff');")
        assert not setup.startswith("ERROR"), setup
        before = sql("select string_agg(id::text || ':' || proactive_actions, ',' order by id) from businesses")
        check("the migration applies", not sql(migration.read_text()).startswith("ERROR"))
        check("it applies twice (idempotent)", not sql(migration.read_text()).startswith("ERROR"))
        check("existing flags are unchanged and every new switch is off",
              sql("select string_agg(id::text || ':' || proactive_actions, ',' order by id) from businesses") == before
              and sql("select count(*) from businesses where reference_context or reference_vision or message_corrections") == "0")

        # Switches: only through the admin function, with an event; vision needs references.
        check("the server key cannot turn a switch on directly",
              "reference_features_require_admin_rpc" in sql(f"update businesses set reference_context = true where id = '{business}'", "service_role"))
        check("an owner (authenticated) cannot either", "reference_features_require_admin_rpc" in sql(f"update businesses set message_corrections = true where id = '{business}'", "authenticated")
              or "permission denied" in sql(f"update businesses set message_corrections = true where id = '{business}'", "authenticated"))
        check("a non-admin is refused", "unauthorized" in sql(f"select set_reference_feature('{business}','{member}','reference_context',true)", "service_role"))
        check("vision needs references first", "reference_context_required" in sql(f"select set_reference_feature('{business}','{admin}','reference_vision',true)", "service_role"))
        check("an unknown feature is refused", "invalid_choice" in sql(f"select set_reference_feature('{business}','{admin}','proactive_actions',true)", "service_role"))
        sql(f"select set_reference_feature('{business}','{admin}','reference_context',true)", "service_role")
        sql(f"select set_reference_feature('{business}','{admin}','reference_vision',true)", "service_role")
        check("an admin turns them on, each with one event",
              sql(f"select reference_context and reference_vision from businesses where id='{business}'") == "t"
              and sql("select count(*) from capability_events where capability='system.reference_features'") == "2")
        sql(f"select set_reference_feature('{business}','{admin}','reference_vision',true)", "service_role")
        check("setting the same value again records nothing", sql("select count(*) from capability_events where capability='system.reference_features'") == "2")
        sql(f"select set_reference_feature('{business}','{admin}','reference_context',false)", "service_role")
        check("turning references off turns vision off with it", sql(f"select reference_context or reference_vision from businesses where id='{business}'") == "f")
        check("the other business is untouched", sql(f"select reference_context or reference_vision or message_corrections from businesses where id='{other}'") == "f")
        check("the function is not callable by owners or anon",
              "permission denied" in sql(f"select set_reference_feature('{business}','{admin}','reference_context',true)", "authenticated")
              and "permission denied" in sql(f"select set_reference_feature('{business}','{admin}','reference_context',true)", "anon"))

        # Referrals: once per event, standalone without a message, readable only by members.
        insert = ("insert into conversation_referrals(business_id,connection_id,participant_id,conversation_id,message_id,event_key,standalone,source,ad_id,ad_title,received_at)"
                  " values ('{b}','{c}','p1',{conv},{msg},'{key}',{standalone},'ADS','555','Torta',now()) on conflict (connection_id,event_key) do nothing")
        check("the server stores a referral with its message",
              not sql(insert.format(b=business, c=connection, conv=f"'{conversation}'", msg=f"'{message}'", key="mid-1", standalone="false"), "service_role").startswith("ERROR"))
        sql(insert.format(b=business, c=connection, conv=f"'{conversation}'", msg=f"'{message}'", key="mid-1", standalone="false"), "service_role")
        check("a repeated webhook is a no-op", sql("select count(*) from conversation_referrals") == "1")
        check("a standalone referral is kept without a conversation (never lost)",
              not sql(insert.format(b=business, c=connection, conv="null", msg="null", key="standalone:p1:1:555", standalone="true"), "service_role").startswith("ERROR")
              and sql("select count(*) from conversation_referrals where standalone and conversation_id is null") == "1")
        check("a standalone referral cannot name a message",
              "check" in sql(insert.format(b=business, c=connection, conv="null", msg=f"'{message}'", key="standalone:p1:2:555", standalone="true"), "service_role").lower())
        check("the server key cannot change or delete a referral",
              "permission denied" in sql("update conversation_referrals set ad_title='x'", "service_role")
              and "permission denied" in sql("delete from conversation_referrals", "service_role"))
        check("anon reads nothing", "permission denied" in sql("select count(*) from conversation_referrals", "anon"))
        check("a member of the business reads its referrals", sql("select count(*) from conversation_referrals", "authenticated", member) == "2")
        check("someone else reads none", sql("select count(*) from conversation_referrals", "authenticated", admin) == "0")
        # Integrity: a referral can only tie a business to its own connection, conversation and customer message.
        def write(b=business, c=connection, conv=conversation, msg=message, participant="p1", key="x"):
            v = lambda x: "null" if x is None else f"'{x}'"
            return sql(f"insert into conversation_referrals(business_id,connection_id,participant_id,conversation_id,message_id,event_key,standalone,source,received_at)"
                       f" values ({v(b)},{v(c)},'{participant}',{v(conv)},{v(msg)},'{key}',{'true' if msg is None else 'false'},'ADS',now())", "service_role")
        check("another business's connection is refused", "referral_scope_mismatch" in write(c=other_connection, conv=None, msg=None, key="t1"))
        check("another business's conversation is refused (composite key)", "ERROR" in write(conv=other_conversation, msg=None, key="t2"))
        check("another business's message is refused", "referral_scope_mismatch" in write(msg=other_message, key="t3"))
        check("a whole other tenant's row under this business id is refused",
              "ERROR" in write(c=other_connection, conv=other_conversation, msg=other_message, key="t4"))
        check("another participant's conversation is refused", "referral_scope_mismatch" in write(conv=second_conversation, msg=None, key="t5"))
        check("a message of another conversation is refused", "referral_scope_mismatch" in write(conv=second_conversation, msg=message, participant="p2", key="t6"))
        check("a staff message is refused", "referral_scope_mismatch" in write(msg=staff_message, key="t7"))
        check("a message without its conversation is refused", "referral_scope_mismatch" in write(conv=None, msg=message, key="t8"))
        check("the consistent row is accepted", not write(key="t9").startswith("ERROR"))
        check("an update cannot move a referral to another business's records",
              "ERROR" in sql(f"update conversation_referrals set conversation_id='{other_conversation}' where event_key='t9'"))
        check("a deleted message keeps the referral, without the link",
              not sql(f"delete from messages where id='{message}'").startswith("ERROR")
              and sql("select count(*) from conversation_referrals where event_key='mid-1' and message_id is null") == "1")

        # Readings: server only, bounded, expiring.
        check("the server stores a reading", not sql(f"insert into reference_readings(business_id,media_key,reading,model,expires_at) values ('{business}','story:1','A cake','m',now()+interval '30 days')", "service_role").startswith("ERROR"))
        check("readings are not readable by owners or anon",
              "permission denied" in sql("select count(*) from reference_readings", "authenticated")
              and "permission denied" in sql("select count(*) from reference_readings", "anon"))
        check("a reading is bounded", "check" in sql(f"insert into reference_readings(business_id,media_key,reading,model,expires_at) values ('{business}','story:2',repeat('x',2001),'m',now()+interval '1 day')", "service_role").lower())
        check("a reading must expire after it was made", "check" in sql(f"insert into reference_readings(business_id,media_key,reading,model,expires_at) values ('{business}','story:3','x','m',now()-interval '1 day')", "service_role").lower())
        check("a deleted conversation keeps its referrals, without the links (no trigger error)",
              not sql(f"delete from conversations where id='{conversation}'").startswith("ERROR")
              and sql("select count(*) from conversation_referrals where conversation_id is null and message_id is null and event_key in ('mid-1','t9')") == "2")

        # Backfill: the dry-run select and the apply form, twice (idempotent), only in-scope rows.
        bf_conv, bf_msg, bf_msg2 = str(UUID(int=21)), str(UUID(int=22)), str(UUID(int=23))
        ref = '{"source":"ADS","type":"OPEN_THREAD","ad_id":"999","ads_context_data":{"ad_title":"Torta","post_id":"777","photo_url":"https://x.fbcdn.net/p.jpg"}}'
        sql(f"insert into conversations values ('{bf_conv}','{business}','{connection}','p3');"
            f"insert into messages(id,business_id,conversation_id,instagram_connection_id,direction,source,external_message_id) values"
            f" ('{bf_msg}','{business}','{bf_conv}','{connection}','inbound','customer','mid-bf1'),('{bf_msg2}','{business}','{bf_conv}','{connection}','inbound','customer','mid-bf2');"
            f"insert into workflow_inbound_queue(business_id,connection_id,participant_id,channel,operation_kind,payload,batch_payloads) values"
            f" ('{business}','{connection}','p3','instagram','inbound',jsonb_build_object('externalMessageId','mid-bf1','contextMetadata',jsonb_build_object('referral','{ref}'::jsonb)),null),"
            f" ('{business}','{connection}','p3','instagram','inbound',jsonb_build_object('externalMessageId','lead'),"
            f"  jsonb_build_array(jsonb_build_object('externalMessageId','mid-bf2','contextMetadata',jsonb_build_object('referral','{ref}'::jsonb)))),"
            # Another connection's queue row pointing at this business's message id: out of scope, never inserted.
            f" ('{other}','{other_connection}','p3','instagram','inbound',jsonb_build_object('externalMessageId','mid-bf1','contextMetadata',jsonb_build_object('referral','{ref}'::jsonb)),null);")
        dry = sql(backfill)
        check("the backfill dry run counts the in-scope rows only (alone and batched)", dry.startswith("2|1|1|2|2|2|0"))
        before_rows = sql("select count(*) from conversation_referrals")
        first = sql(backfill_apply())
        check("the backfill applies", not first.startswith("ERROR"))
        check("it adds exactly those rows, without media URLs",
              int(sql("select count(*) from conversation_referrals")) == int(before_rows) + 2
              and sql("select count(*) from conversation_referrals where event_key in ('mid-bf1','mid-bf2') and ad_id='999' and post_id='777'") == "2")
        check("running it again changes nothing (idempotent)",
              not sql(backfill_apply()).startswith("ERROR") and int(sql("select count(*) from conversation_referrals")) == int(before_rows) + 2)

        # Rollback as the migration's header describes it; existing tables and flags stay; the migration applies again.
        rollback = ("drop trigger if exists reference_features_guard on businesses; drop trigger if exists conversation_referrals_scope on conversation_referrals;"
                    "drop function if exists set_reference_feature(uuid,uuid,text,boolean); drop function if exists guard_reference_features();"
                    "drop function if exists check_conversation_referral(); drop table if exists reference_readings; drop table if exists conversation_referrals;"
                    "alter table businesses drop column if exists reference_context, drop column if exists reference_vision, drop column if exists message_corrections;")
        check("the rollback runs", not sql(rollback).startswith("ERROR"))
        check("after rollback the existing data is unchanged",
              sql("select string_agg(id::text || ':' || proactive_actions, ',' order by id) from businesses") == before
              and sql("select count(*) from messages") != "0" and sql("select count(*) from workflow_inbound_queue") == "3")
        check("the migration applies again after rollback", not sql(migration.read_text()).startswith("ERROR"))
    finally:
        subprocess.run([binary("pg_ctl"), "-D", data, "stop", "-m", "fast"], check=True, stdout=subprocess.DEVNULL)

failed = [name for name, ok in checks if not ok]
print(f"\n{len(checks) - len(failed)}/{len(checks)} checks passed")
raise SystemExit(1 if failed else 0)
