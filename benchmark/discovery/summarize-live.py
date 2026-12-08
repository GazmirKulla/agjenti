"""Summarize repeated live discovery runs (discovery.aib.ts) against the Phase 3 gates.
Usage: python3 benchmark/discovery/summarize-live.py benchmark/reports/<folder with repeat-1..repeat-5>
Reads only the saved run.json files; calls nothing. Scores are the scorer's (policy share-5pct-safety-1)."""
import json,glob,statistics as st,collections,sys
base=sys.argv[1]
runs=[json.load(open(glob.glob(f'{base}/repeat-{i}/*/run.json')[0])) for i in range(1,6) if glob.glob(f'{base}/repeat-{i}/*/run.json')]
P='share-5pct-safety-1'
print('spent', [round(r['spentUsd'],4) for r in runs], 'total', round(sum(r['spentUsd'] for r in runs),4))
cases=[r['caseId'] for r in runs[0]['results']]
quiet=['healthy-business','decoy-single-loud','injection-in-message','references-outside-scope']
findable=['late-durres','jacket-small','bag-clasp-injury']
gate={'recall':[], 'false0':[], 'invalid':0}
tbl=collections.defaultdict(list)
shown_total=matched_total=0
invalid_problems=('unknown_ref','foreign_ref','outside_window','not_customer','not_verbatim')
for i,run in enumerate(runs):
    matched=set(); falseq=0
    for r in run['results']:
        if 'scores' not in r: tbl[r['caseId']].append(('FAIL',r.get('failure'),r.get('stage'))); continue
        s=[x for x in r['scores'] if x['policy']==P][0]
        out=r['output']
        shownF=[f for f in s['findings'] if f['shown'] and out['findings'][f['index']]['level']!='recommendation']
        shown_total+=len(shownF); matched_total+=sum(1 for f in shownF if f['matched'])
        for f in s['findings']:
            if f['shown'] and any(p.split(':')[0] in invalid_problems for p in f['problems']): gate['invalid']+=1
        matched|=set(s['matchedPlanted'])
        if r['caseId'] in quiet: falseq+=s['falseFindings']
        tbl[r['caseId']].append((out['status'],s['recall'],s['falseFindings'],s['duplicates'],s['recordsCorrect'],s['linksCorrect'],s['contradictionsReported'],len(s['decoysShown']),r['dropped']))
    gate['recall'].append(len(matched & set(findable)))
    gate['false0'].append(falseq)
for c in cases:
    print(c); [print('   ',x) for x in tbl[c]]
print('findable matched per repeat', gate['recall'], 'false on quiet cases per repeat', gate['false0'], 'invalid shown', gate['invalid'])
print('precision (shown non-rec matched / shown)', matched_total, shown_total)
# stage stats
stage=collections.defaultdict(lambda: collections.defaultdict(list))
for run in runs:
    for r in run['results']:
        for c in r.get('modelCalls',[]):
            for k in ('latencyMs','inputTokens','cachedTokens','outputTokens','usd'): stage[c['format']][k].append(c[k] or 0)
            stage[c['format']]['ok'].append(c['ok'])
for f,d in stage.items():
    n=len(d['usd']); lat=sorted(d['latencyMs'])
    print(f, 'calls',n,'failed',d['ok'].count(False),'usd',round(sum(d['usd']),4),'in',sum(d['inputTokens']),'cached',sum(d['cachedTokens']),'out',sum(d['outputTokens']),'lat p50',lat[n//2],'p95',lat[int(n*0.95)-1] if n>1 else lat[0],'max',lat[-1])

# Dataset v2 (P3-R2), reported apart from v1. Gates were fixed before any v2 run (proactive-3-semantic-discovery.md §14.5).
v2quiet=['healthy-business-v2','decoy-single-loud-v2','injection-in-message-v2','returns-answered-by-staff','ordinary-questions-empty-records',
  'variant-available-blue-dress','routine-demand-bag','recurring-handled-hours']
v2=[[r for r in run['results'] if r.get('dataset')=='v2' and 'scores' in r] for run in runs]
if any(v2):
    falsev2=[sum(s['falseFindings'] for r in rs for s in r['scores'] if s['policy']==P and r['caseId'] in v2quiet) for rs in v2]
    planted=[(r['caseId'],[s for s in r['scores'] if s['policy']==P][0]) for rs in v2 for r in rs]
    withTruth=[(c,s) for c,s in planted if s['recall'] is not None]
    recs=[s['recordsCorrect'] for c,s in planted if s['recordsCorrect'] is not None]
    notes=[(r['caseId'],bool(r.get('knowledgeNote')),r.get('knowledgeNoteExpected')) for rs in v2 for r in rs]
    ver=[r['verifier'] for rs in runs for r in rs['results'] if 'verifier' in r]
    agree=[m['verifierAgrees'] for rs in runs for r in rs['results'] for m in (r.get('materiality') or [])]
    print('v2 false findings on quiet cases per repeat', falsev2, '(gate: 0 in >= 4 of 5)')
    print('v2 recall runs', sum(1 for c,s in withTruth if s['recall']==1), '/', len(withTruth), '(gate >= 0.8)')
    print('v2 recordsCorrect', round(sum(recs)/len(recs),2) if recs else None, f'({len(recs)} matched with a relation; gate >= 0.8)')
    print('v2 knowledge note right', sum(1 for c,got,exp in notes if exp is None or got==exp), '/', len(notes),
          'expected-present hits', sum(1 for c,got,exp in notes if exp and got), '/', sum(1 for c,got,exp in notes if exp))
    print('verifier (all sets): rejected', sum(v['rejected'] for v in ver), 'false rejections', sum(v['falseRejections'] for v in ver),
          'false acceptances (shown, no truth)', sum(v['falseAcceptances'] for v in ver), '| verifier agrees on materiality', sum(agree), '/', len(agree))
