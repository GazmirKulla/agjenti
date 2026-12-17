"""Run against a disposable, migrated local Docker database ending in _test."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import subprocess
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--container', required=True)
parser.add_argument('--database', required=True)
a = parser.parse_args()
if not a.container.startswith('supabase_db_agjenti-e2e-local') or not a.database.endswith('_test'):
    parser.error('Only an isolated local Supabase test database is allowed')

def sql(query):
    result = subprocess.run(['docker', 'exec', '-i', a.container, 'psql', '-X', '-qAt', '-U', 'postgres',
                           '-d', a.database, '-v', 'ON_ERROR_STOP=1'], input=query, text=True,
                          capture_output=True, timeout=30)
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
finally:
    sql(f"delete from public.businesses where id='{business}';")
