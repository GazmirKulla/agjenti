"""Real competing PostgreSQL transactions for consume_assistant_reply, on a disposable local database only.
Usage: python3 supabase/tests/assistant_reply_billing_concurrency.py --host 127.0.0.1 --port 55440 [--user postgres]
       [--migration supabase/migrations/20261231120000_assistant_reply_billing.sql]
With --migration on a database that does not have it yet, replies are first stored by the previous version, then the
migration is applied: those replies must never be counted again. No provider calls. Only UUID-scoped rows are removed.
"""
import argparse
import concurrent.futures
import json
import subprocess
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--host', default='/tmp')
parser.add_argument('--port', type=int, required=True)
parser.add_argument('--user', default='postgres')
parser.add_argument('--database', default='postgres')
parser.add_argument('--migration')
args = parser.parse_args()
assert args.host in ('/tmp', '127.0.0.1', 'localhost') and 1024 < args.port < 65536, 'Local databases only'
base = ['psql', '-h', args.host, '-p', str(args.port), '-U', args.user, '-d', args.database, '-X', '-qAt', '-v', 'ON_ERROR_STOP=1']


def sql(text):
    result = subprocess.run(base, input=text, text=True, capture_output=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip())
    return result.stdout.strip()


ids = {k: str(uuid.uuid4()) for k in ['owner', 'b', 'b2', 'conv', 'conv2']}
FP = 'b' * 64


def revision(conv):
    return sql(f"select revision from assistant_conversations where id='{conv}';")


def reply(b, conv, request):
    """Stores one turn through the real conversation writes, as the application does."""
    payload = json.dumps({'content': 'Pyetje', 'fingerprint': FP})
    sql(f"select write_assistant_conversation('{b}','{ids['owner']}','{conv}','begin',{revision(conv)},'{request}','{payload}');"
        f"select write_assistant_conversation('{b}','{ids['owner']}','{conv}','finish',null,'{request}','{{\"content\":\"Përgjigje\"}}');")


def used(b):
    return int(sql(f"select business_allowance('{b}')->>'used';"))


def column_exists():
    return sql("select count(*) from information_schema.columns where table_schema='public' and table_name='assistant_messages' and column_name='billing';") == '1'


def hold_then_count(b, conv, request, seconds):
    """Counts inside a transaction that keeps its locks for a while, so the other call must wait for it."""
    return sql(f"begin; select consume_assistant_reply('{b}','{conv}','{request}'); select pg_sleep({seconds}); commit;")


def later_count(b, conv, request, delay):
    time.sleep(delay)
    return sql(f"select consume_assistant_reply('{b}','{conv}','{request}');")


try:
    sql(f"insert into auth.users(id,email) values('{ids['owner']}','reply-billing-{ids['owner']}@example.invalid');")
    for key in ['b', 'b2']:
        sql(f"insert into businesses(id,name,slug,billing_user_id) values('{ids[key]}','Reply billing','reply-billing-{ids[key]}','{ids['owner']}');"
            f"insert into business_users(business_id,user_id,role) values('{ids[key]}','{ids['owner']}','owner');")
    sql(f"select write_assistant_conversation('{ids['b']}','{ids['owner']}','{ids['conv']}','create');"
        f"select write_assistant_conversation('{ids['b2']}','{ids['owner']}','{ids['conv2']}','create');")

    if args.migration and not column_exists():
        # The previous version: a reply stored and counted, and one stored whose count was lost in a crash.
        old_counted, old_crashed = str(uuid.uuid4()), str(uuid.uuid4())
        reply(ids['b'], ids['conv'], old_counted)
        assert sql(f"select consume_assistant_message('{ids['b']}');") == 't'
        reply(ids['b'], ids['conv'], old_crashed)
        before = used(ids['b'])
        with open(args.migration) as f:
            sql('begin;\n' + f.read() + '\ncommit;')
        assert sql(f"select count(*) from assistant_messages where conversation_id='{ids['conv']}' and role='assistant' and billing='legacy';") == '2'
        for request in [old_counted, old_crashed]:
            assert sql(f"select consume_assistant_reply('{ids['b']}','{ids['conv']}','{request}');") == 'settled'
        assert used(ids['b']) == before, 'A reply stored before the migration was counted again'
        # An application instance still on the previous version during a rolling deployment keeps working.
        rolling = str(uuid.uuid4())
        reply(ids['b'], ids['conv'], rolling)
        assert sql(f"select consume_assistant_message('{ids['b']}');") == 't'
        assert used(ids['b']) == before + 1
        assert sql(f"select billing is null from assistant_messages where conversation_id='{ids['conv']}' and request_id='{rolling}' and role='assistant';") == 't'
        print('Historical replies: not counted again after the migration; the previous version still works after it (its replies stay unmarked: assistant_reply_billing_lifecycle.py)')
    assert column_exists(), 'Apply the migration first, or pass --migration on a database without it'

    # The same request counted by two calls at once (a resend racing the original): counted once, the other waits.
    request = str(uuid.uuid4())
    reply(ids['b'], ids['conv'], request)
    before = used(ids['b'])
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(hold_then_count, ids['b'], ids['conv'], request, 1.5)
        second = pool.submit(later_count, ids['b'], ids['conv'], request, 0.3)
        results = sorted([first.result(), second.result()])
    assert results == ['charged', 'settled'], results
    assert used(ids['b']) == before + 1, 'The same request was counted twice'

    # Two different requests, two businesses, one shared payer with one message left: exactly one is counted.
    a, b = str(uuid.uuid4()), str(uuid.uuid4())
    reply(ids['b'], ids['conv'], a)
    reply(ids['b2'], ids['conv2'], b)
    period = sql(f"select business_allowance('{ids['b']}')->>'periodStart';")
    sql(f"update account_usage set used=999 where user_id='{ids['owner']}' and period_start='{period}'; update account_billing set extra_messages=0 where user_id='{ids['owner']}';")
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(hold_then_count, ids['b'], ids['conv'], a, 1.5)
        second = pool.submit(later_count, ids['b2'], ids['conv2'], b, 0.3)
        results = sorted([first.result(), second.result()])
    assert results == ['charged', 'unavailable'], results
    assert sql(f"select used from account_usage where user_id='{ids['owner']}' and period_start='{period}';") == '1000'
    assert sql(f"select business_allowance('{ids['b']}')->>'available';") == '0'
    print('Concurrent counting of one request, and the last message raced by two businesses, passed')
finally:
    sql(f"delete from businesses where id in ('{ids['b']}','{ids['b2']}'); delete from account_usage where user_id='{ids['owner']}';"
        f"delete from account_billing where user_id='{ids['owner']}'; delete from auth.users where id='{ids['owner']}';")
