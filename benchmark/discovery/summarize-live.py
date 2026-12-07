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
