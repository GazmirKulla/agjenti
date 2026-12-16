"""Delivery and payment revision (20261230120000): the check and the write are one locked transaction.

Run against a disposable, migrated local database ending in _test: either the isolated local Supabase container
(--container supabase_db_agjenti-e2e-local...) or a local PostgreSQL socket (--socket DIR --port N).
--rollback also applies supabase/operations/rollback_fulfillment_revision.sql and the migration again (recovery).
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import pathlib
import subprocess
import threading
import time
import uuid

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--container')
parser.add_argument('--socket')
parser.add_argument('--port', default='5432')
parser.add_argument('--database', required=True)
parser.add_argument('--rollback', action='store_true')
a = parser.parse_args()
if not a.database.endswith('_test') or bool(a.container) == bool(a.socket):
    parser.error('One isolated local *_test database: --container or --socket')
if a.container and not a.container.startswith('supabase_db_agjenti-e2e-local'):
    parser.error('Only an isolated local Supabase test database is allowed')
root = pathlib.Path(__file__).resolve().parents[2]


def psql():
    base = ['psql', '-X', '-qAt', '-U', 'postgres', '-d', a.database, '-v', 'ON_ERROR_STOP=1']
    return ['docker', 'exec', '-i', a.container, *base] if a.container else [*base, '-h', a.socket, '-p', a.port]


def sql(query, timeout=30):
    result = subprocess.run(psql(), input=query, text=True, capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(result.stderr.strip())
    return result.stdout.strip()


def refused(query):
    try:
        sql(query)
    except RuntimeError as error:
        return str(error)
    return None


def config(label, payment=None):
    method = {'id': str(uuid.uuid4()), 'kind': 'pickup', 'label': label, 'feeMode': 'none', 'customerFields': [], 'zones': [],
              'paymentIds': [payment['id']] if payment else []}
    return {'methods': [method], 'payments': [payment] if payment else []}


def save(business, cfg, expected=None, role='service_role', hold=0):
    arg = 'null' if expected is None else str(expected)
    payload = json.dumps(cfg).replace("'", "''")
    return (f"set role {role}; begin; select public.save_fulfillment_config('{business}','{payload}'::jsonb,{arg});"
            + (f" select pg_sleep({hold});" if hold else '') + ' commit;')


def revision(business):
    return int(sql(f"select coalesce((select revision from public.fulfillment_revisions where business_id='{business}'),0);"))


def labels(business):
    return sql(f"select coalesce(string_agg(label, ',' order by position),'') from public.fulfillment_methods where business_id='{business}';")


def new_business(name):
    business = str(uuid.uuid4())
    sql(f"insert into public.businesses(id,name,slug) values('{business}','{name}','rev-{business}');")
    return business


created = []
try:
    a1 = new_business('Revision A'); created.append(a1)
    b1 = new_business('Revision B'); created.append(b1)

    # 1. A business that never saved reads 0; every save advances it; a stale expected revision changes nothing.
    assert revision(a1) == 0
    sql(save(a1, config('Fillimi'), expected=0))
    r1 = revision(a1)
    assert r1 > 0
    error = refused(save(a1, config('Nga një lexim i vjetër'), expected=0))
    assert error and 'fulfillment_revision_changed' in error, error
    assert labels(a1) == 'Fillimi' and revision(a1) == r1
    print('PASS: a save from an older revision is refused and changes nothing')

    # 2. Check-then-write under the lock: a manual save holds the business row; the Assistant's save, prepared from the
    # revision before it, waits for the lock and is then refused, so the manual change is never overwritten.
    base = revision(a1)
    manual = threading.Thread(target=lambda: sql(save(a1, config('Nga faqja'), hold=1.5)))
    manual.start(); time.sleep(0.4)
    started = time.monotonic()
    error = refused(save(a1, config('Nga Asistenti'), expected=base))
    waited = time.monotonic() - started
    manual.join()
    assert error and 'fulfillment_revision_changed' in error, error
    assert waited >= 0.8, f'the Assistant save did not wait for the lock ({waited:.2f}s)'
    assert labels(a1) == 'Nga faqja' and revision(a1) > base
    print(f'PASS: an Assistant save waits {waited:.1f}s for a concurrent manual save and is refused after it commits')

    # 3. Eight confirmed Assistant changes prepared from the same revision: exactly one is written.
    base = revision(a1)
    attempts = [f'Paralel {i}' for i in range(8)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        errors = list(pool.map(lambda label: refused(save(a1, config(label), expected=base)), attempts))
    winners = [label for label, error in zip(attempts, errors) if error is None]
    assert len(winners) == 1, errors
    assert all('fulfillment_revision_changed' in e for e in errors if e), errors
    assert labels(a1) == winners[0] and revision(a1) > base
    print('PASS: of 8 concurrent Assistant saves from one revision exactly one is written, 7 are refused')

    # 4. A manual save carries no revision: after an Assistant change it still saves (the page's last-writer-wins, as
    # before this migration) and advances the revision, so any Assistant proposal prepared earlier is refused.
    base = revision(a1)
    sql(save(a1, config('Asistenti'), expected=base))
    after_assistant = revision(a1)
    sql(save(a1, config('Faqja pa revizion')))
    assert labels(a1) == 'Faqja pa revizion' and revision(a1) > after_assistant
    print('PASS: a manual save without a revision still saves and advances the revision (known: it may overwrite)')

    # 5. The two-argument call of the release before this migration resolves to the new function and advances the revision.
    base = revision(a1)
    payload = json.dumps(config('Versioni i vjetër')).replace("'", "''")
    sql(f"set role service_role; select public.save_fulfillment_config(p_business=>'{a1}', p_config=>'{payload}'::jsonb);")
    sql(f"set role service_role; select public.save_fulfillment_config('{a1}', '{payload}'::jsonb);")
    assert revision(a1) > base and labels(a1) == 'Versioni i vjetër'
    assert sql("select count(*) from pg_proc where proname='save_fulfillment_config';") == '1'
    print('PASS: the old two-argument call (named and positional) still saves and advances the revision')

    # 6. Website-managed delivery: a sync advances the revision; the business's own save stays refused, and a stale
    # revision is reported as stale first.
    base = revision(b1)
    website = {'methods': [{'externalId': 'courier', 'kind': 'courier', 'label': 'Korrier i webit', 'customerFields': [], 'paymentIds': []}], 'payments': []}
    sql(f"set role service_role; select public.save_website_fulfillment('{b1}','{json.dumps(website)}'::jsonb);")
    synced = revision(b1)
    assert synced > base
    error = refused(save(b1, config('Pronari'), expected=synced))
    assert error and 'fulfillment_from_website' in error, error
    error = refused(save(b1, config('Pronari'), expected=base))
    assert error and 'fulfillment_revision_changed' in error, error
    sql(f"set role service_role; select public.save_website_fulfillment('{b1}', null);")
    assert revision(b1) > synced and labels(b1) == ''
    print('PASS: website syncs advance the revision; a website-managed configuration still refuses the owner save')

    # 7. Tenant isolation and authorization: one business's save never moves another's revision; only the service role
    # may call the save or read revisions.
    before_b = revision(b1)
    sql(save(a1, config('Vetëm A'), expected=revision(a1)))
    assert revision(b1) == before_b
    for role in ('anon', 'authenticated'):
        assert sql(f"select has_function_privilege('{role}','public.save_fulfillment_config(uuid,jsonb,bigint)','execute');") == 'f'
        assert sql(f"select has_table_privilege('{role}','public.fulfillment_revisions','select');") == 'f'
        error = refused(save(a1, config('Pa leje'), expected=revision(a1), role=role))
        assert error and 'permission denied' in error, error
    assert sql("select has_function_privilege('service_role','public.save_fulfillment_config(uuid,jsonb,bigint)','execute');") == 't'
    print('PASS: revisions are per business; anon and authenticated cannot save or read revisions')

    # 8. Rollback and recovery: the previous functions return, and applying the migration again never reuses a revision.
    if a.rollback:
        last = revision(a1)
        sql((root / 'supabase/operations/rollback_fulfillment_revision.sql').read_text())
        assert sql("select to_regclass('public.fulfillment_revisions') is null;") == 't'
        assert sql("select pg_get_function_identity_arguments(oid) from pg_proc where proname='save_fulfillment_config';") == 'p_business uuid, p_config jsonb'
        sql(f"set role service_role; select public.save_fulfillment_config('{a1}', '{payload}'::jsonb);")
        sql((root / 'supabase/migrations/20261230120000_fulfillment_revision.sql').read_text())
        assert revision(a1) == 0
        sql(save(a1, config('Pas rikthimit'), expected=0))
        assert revision(a1) > last, (revision(a1), last)
        assert refused(save(a1, config('Revizion i vjetër'), expected=last))
        print('PASS: rollback restores the previous functions; the migration applies again and no revision repeats')
finally:
    for business in created:
        sql(f"delete from public.businesses where id='{business}';")
