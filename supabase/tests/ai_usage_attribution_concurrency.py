"""Run against a disposable, migrated local Docker database ending in _test."""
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

business = str(uuid.uuid4())
try:
    sql(f"insert into public.businesses(id,name,slug) values('{business}','Concurrent usage','usage-{business}');")
    labels = [('assistant', 'utility', 'assistant.turn'), ('customer', 'customer', 'customer.reply')]
    def record(i):
        agent, role, workload = labels[i % 2]
        sql(f"set role service_role; select public.record_ai_usage_attributed('{business}','gpt-x',10,1,4,'{agent}','{role}','{workload}','live');")
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(record, range(48)))
    totals = sql(f"select calls||','||input_tokens||','||cached_tokens from public.ai_usage_daily where business_id='{business}'")
    assert totals == '48,480,192', totals
    split = sql(f"select string_agg(workload||':'||calls, ',' order by workload) from public.ai_usage_attributed where business_id='{business}'")
    assert split == 'assistant.turn:24,customer.reply:24', split
    assert sql(f"select calls from public.ai_usage_unattributed where business_id='{business}'") == '0'
    print('PASS: 48 concurrent calls on two keys: totals 48, attributed 24 + 24, nothing unattributed')
    # Old and new application instances during a deploy: both writers at once on the same totals row.
    def mixed(i):
        if i % 3 == 0:
            sql(f"set role service_role; select public.record_ai_usage('{business}','gpt-m',10,1,0);")
        else:
            sql(f"set role service_role; select public.record_ai_usage_attributed('{business}','gpt-m',10,1,0,'customer','customer','customer.reply','live');")
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(mixed, range(30)))
    assert sql(f"select calls from public.ai_usage_daily where business_id='{business}' and model='gpt-m'") == '30'
    assert sql(f"select calls from public.ai_usage_attributed where business_id='{business}' and model='gpt-m'") == '20'
    assert sql(f"select calls from public.ai_usage_unattributed where business_id='{business}' and model='gpt-m'") == '10'
    print('PASS: old and new writers concurrently: totals 30 = attributed 20 + unattributed 10 (the old callers)')
finally:
    sql(f"delete from public.businesses where id='{business}';")
