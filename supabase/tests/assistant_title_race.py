"""The title operation racing a manual rename and a second title (two sessions). Disposable *_test database only."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import subprocess
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--container', help='an isolated local Supabase test container (docker exec)')
parser.add_argument('--socket', help='or a private Unix socket directory of a throwaway local server (no TCP)')
parser.add_argument('--database', required=True)
a = parser.parse_args()
if not a.database.endswith('_test') or bool(a.container) == bool(a.socket):
    parser.error('Give one of --container or --socket, and a database ending in _test')
if a.container and not a.container.startswith('supabase_db_agjenti-e2e-local'):
    parser.error('Only an isolated local Supabase test database is allowed')

def sql(query):
    command = (['docker', 'exec', '-i', a.container, 'psql', '-U', 'postgres'] if a.container else ['psql', '-h', a.socket]) \
        + ['-X', '-qAt', '-d', a.database, '-v', 'ON_ERROR_STOP=1']
    result = subprocess.run(command, input=query, text=True, capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()

b, u = str(uuid.uuid4()), str(uuid.uuid4())
w = lambda c, op, rev='null', req='null', payload='{}': f"select public.write_assistant_conversation('{b}','{u}','{c}','{op}',{rev},{req},'{payload}'::jsonb)"

def finished_conversation():
    c, r = str(uuid.uuid4()), str(uuid.uuid4())
    sql(w(c, 'create'))
    sql(w(c, 'begin', '0', f"'{r}'", '{"content":"Pyetje","fingerprint":"' + 'a' * 64 + '"}'))
    q = w(c, 'finish', 'null', "'" + r + "'", '{"content":"Përgjigje"}')
    rev = sql("select (" + q[len("select "):] + ")->>'revision'")
    return c, r, int(rev)

try:
    sql(f"insert into auth.users(id) values('{u}'); insert into public.businesses(id,name,slug) values('{b}','Race','race-{b}');"
        f"insert into public.business_users(business_id,user_id,role) values('{b}','{u}','owner');")
    outcomes = []
    for _ in range(12):
        c, r, rev = finished_conversation()
        # The title holds the row lock for a moment; the rename (with the revision the panel had) arrives meanwhile.
        stmt = w(c, 'title', 'null', "'" + r + "'", '{"title":"Automatik"}')
        title = lambda: sql("begin; " + stmt + "; select pg_sleep(0.2); commit;")
        rename = lambda: sql(w(c, 'rename', str(rev), 'null', '{"title":"Emri im"}'))
        with ThreadPoolExecutor(max_workers=2) as pool:
            jobs = [pool.submit(title), pool.submit(rename)]
            [j.result() for j in jobs]
        final = sql(f"select title||'|'||title_generated||'|'||revision from public.assistant_conversations where id='{c}'")
        outcomes.append(final)
        assert final == f'Emri im|true|{rev + 1}', final
    print(f'PASS: title racing a rename, 12 times: the rename always wins, revision bumped once (by the rename only)')
    # Two titles at once (two quick turns, two instances): one write, the other a no-op.
    c, r, rev = finished_conversation()
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda t: sql(w(c, 'title', 'null', "'" + r + "'", '{"title":"' + t + '"}')), ['Një', 'Dy']))
    final = sql(f"select title||'|'||revision from public.assistant_conversations where id='{c}'")
    assert final in (f'Një|{rev}', f'Dy|{rev}'), final
    print(f'PASS: two concurrent titles: one stored ({final.split("|")[0]}), the other a no-op, revision unchanged')
finally:
    sql(f"delete from public.businesses where id='{b}'; delete from auth.users where id='{u}';")
