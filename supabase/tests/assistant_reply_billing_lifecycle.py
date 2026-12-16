"""Mixed application versions, rollbacks and re-application of 20261231120000_assistant_reply_billing, on a disposable
local database that already has the migration. Each step calls exactly what one application version calls:
  previous version: write_assistant_conversation begin/finish, then consume_assistant_message(business)
  current version:  write_assistant_conversation begin/finish, then consume_assistant_reply(business, conversation, request)
                    (before the migration: consume_assistant_message, its fallback)
Usage: python3 supabase/tests/assistant_reply_billing_lifecycle.py --host 127.0.0.1 --port 55440
The migration is dropped and re-applied during the run (local only). Only UUID-scoped rows are removed.
"""
import argparse
import json
import pathlib
import subprocess
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--host', default='/tmp')
parser.add_argument('--port', type=int, required=True)
parser.add_argument('--user', default='postgres')
args = parser.parse_args()
assert args.host in ('/tmp', '127.0.0.1', 'localhost') and 1024 < args.port < 65536, 'Local databases only'
base = ['psql', '-h', args.host, '-p', str(args.port), '-U', args.user, '-d', 'postgres', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1']
root = pathlib.Path(__file__).resolve().parents[2]
MIGRATION = (root / 'supabase/migrations/20261231120000_assistant_reply_billing.sql').read_text()
SEAL = (root / 'supabase/operations/assistant_reply_billing_seal.sql').read_text()
ROLLBACK = 'drop function public.consume_assistant_reply(uuid, uuid, uuid); alter table public.assistant_messages drop column billing;'


def sql(text, *variables):
    extra = [arg for name, value in variables for arg in ('-v', f'{name}={value}')]
    result = subprocess.run(base + extra, input=text, text=True, capture_output=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip())
    return result.stdout.strip()


owner, b, conv = (str(uuid.uuid4()) for _ in range(3))
FP = 'd' * 64


def store(days_ago=0):
    """One turn stored by either version (the conversation writes are the same in both)."""
    request = str(uuid.uuid4())
    rev = sql(f"select revision from assistant_conversations where id='{conv}';")
    sql(f"select write_assistant_conversation('{b}','{owner}','{conv}','begin',{rev},'{request}','{json.dumps({'content': 'x', 'fingerprint': FP})}');"
        f"select write_assistant_conversation('{b}','{owner}','{conv}','finish',null,'{request}','{{\"content\":\"y\"}}');")
    if days_ago:
        sql(f"update assistant_messages set created_at=created_at-interval '{days_ago} days' where conversation_id='{conv}' and request_id='{request}';")
    return request


def old_count():
    assert sql(f"select consume_assistant_message('{b}');") == 't'


def new_count(request):
    return sql(f"select consume_assistant_reply('{b}','{conv}','{request}');")


def used():
    return int(sql(f"select business_allowance('{b}')->>'used';"))


def mark(request):
    return sql(f"select coalesce(billing,'null') from assistant_messages where conversation_id='{conv}' and request_id='{request}' and role='assistant';")


def now():
    return sql('select clock_timestamp();')


try:
    sql(f"insert into auth.users(id,email) values('{owner}','lifecycle-{owner}@example.invalid');"
        f"insert into businesses(id,name,slug,billing_user_id) values('{b}','Lifecycle','lifecycle-{b}','{owner}');"
        f"insert into business_users(business_id,user_id,role) values('{b}','{owner}','owner');"
        f"select write_assistant_conversation('{b}','{owner}','{conv}','create');")
    assert sql("select count(*) from pg_proc where proname='consume_assistant_reply';") == '1', 'Apply the migration first'

    # 1. Previous version still serving after the migration (out-of-order rollout, or an application rollback).
    since = now()
    r_old = store()
    old_count()
    assert mark(r_old) == 'null'
    sql(f"update assistant_messages set created_at=created_at-interval '3 days' where conversation_id='{conv}' and request_id='{r_old}';")
    before = used()
    # Days later, the rollout is long over: the current version counts it AGAIN. Not bounded by the rollout window.
    assert new_count(r_old) == 'charged' and used() == before + 1
    print('1. previous version after the migration: its replies are counted again on a resend days later (exposure persists)')

    # 1b. The seal procedure, over the window the previous version served, prevents it.
    r_old2 = store()
    old_count()
    until = now()
    sql(SEAL, ('since', since), ('until', until))
    before = used()
    assert mark(r_old2) == 'legacy' and new_count(r_old2) == 'settled' and used() == before
    r_after = store()  # stored after the window by the current version: not sealed
    assert mark(r_after) == 'null' and new_count(r_after) == 'charged'
    print('1b. sealing the window: no second count; replies outside the window are untouched')

    # 2. Current version stored and counted; a resend reaches an instance still on the previous version.
    r_new = store()
    assert new_count(r_new) == 'charged'
    before = used()
    old_count()  # the previous version counts every recovered resend, marker or not
    assert used() == before + 1 and mark(r_new) == 'charged'
    assert new_count(r_new) == 'settled'
    print('2. current → previous version: counted again only while a previous-version instance serves; the mark is kept')

    # 3. Migration rolled back (column dropped), the previous version serves, then the migration is re-applied.
    r_charged = store(); assert new_count(r_charged) == 'charged'
    r_crashed = store()  # stored, count never ran
    sql(ROLLBACK)
    r_between = store(); old_count()
    sql('begin;\n' + MIGRATION + '\ncommit;')
    before = used()
    states = [new_count(r) for r in (r_charged, r_crashed, r_between)]
    assert states == ['settled', 'settled', 'settled'] and used() == before, states
    print('3. drop + re-apply: every earlier reply reads legacy: no duplicates, but a reply whose count never ran is never counted')

    # 4. Recommended order: current version deployed everywhere BEFORE the migration (it falls back to the old function).
    sql(ROLLBACK)
    r_pre = store(); old_count()  # current version, fallback
    r_inflight = store()  # stored before the migration commits; its count runs right after
    sql('begin;\n' + MIGRATION + '\ncommit;')
    before = used()
    assert new_count(r_pre) == 'settled' and used() == before
    assert new_count(r_inflight) == 'settled' and used() == before  # never counted: the one in-flight request at apply time
    r_post = store()
    assert new_count(r_post) == 'charged' and new_count(r_post) == 'settled'
    print('4. deploy first, then migrate: no duplicates; a request in flight while the migration commits stays uncounted')
finally:
    sql(f"delete from businesses where id='{b}'; delete from account_usage where user_id='{owner}';"
        f"delete from account_billing where user_id='{owner}'; delete from auth.users where id='{owner}';")
