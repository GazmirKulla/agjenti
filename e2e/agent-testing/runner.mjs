// Takes the tests that were started from the panel and runs them. On the server it is the service of
// docker-compose.agent-test.yml, which reaches the panel and OpenAI only through gate.mjs and holds no key. For
// development it also runs on this machine:  yarn e2e:agent-testing:runner
// It asks the panel for work; the panel never reaches this machine. `.env.atest` holds its three settings:
//   ATEST_OPENAI_KEY (a test key), ATEST_PANEL_URL (the panel's address), ATEST_RUNNER_TOKEN (the same as the panel's
//   AGENT_TEST_RUNNER_TOKEN). The token can only take an approved test and return results; no database key is here.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { root } from '../local.mjs';
import { leftovers, destroyRun } from './environment.mjs';
import { runBusinessTest } from './business-run.mjs';
import { KEY_FILE, realModel, testKey } from './real-model.mjs';

const GATE = 'http://gate:8080'; // The only name the container's network knows.
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = message => console.log(`${new Date().toLocaleTimeString('sq-AL')} ${message}`);

export function panel({ url, token }) {
  const address = new URL(url), local = ['127.0.0.1', 'localhost'].includes(address.hostname) || url === GATE;
  if (address.protocol !== 'https:' && !(local && address.protocol === 'http:')) throw new Error('atest_panel_address_refused');
  if (!token || token.length < 32) throw new Error('atest_runner_token_missing');
  return async body => {
    const response = await fetch(new URL('/api/agent-testing/runner', address), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`panel_${response.status}`);
    return response.json();
  };
}
/** A result is paid for: a short network failure must not lose it. */
async function keep(call, body) {
  for (let attempt = 0; ; attempt++) {
    try { return await call(body); } catch (error) { if (attempt === 5 || /^panel_4/.test(error.message)) throw error; await wait(2000 * 2 ** attempt); }
  }
}

/** One round: nothing to do, or one whole test. */
export async function takeOne(call, { key, upstream, commit = 'local' }) {
  const { run } = await call({ op: 'claim', commit });
  if (!run) return false;
  const held = { run: run.id, token: run.token };
  log(`Nis testin ${run.id} (${run.scenarioIds.length} biseda, deri në $${run.maxCostUsd})`);
  const model = realModel({ key, maxUsd: run.maxCostUsd, maxCalls: 60 * run.scenarioIds.length, ...(upstream ? { upstream } : {}) });
  const beat = setInterval(() => call({ op: 'report', ...held }).catch(() => {}), 60_000);
  // One at a time, always the newest: what is shown meanwhile must never slow the test down or stop it.
  let newest, sending;
  const onLive = conversations => { newest = conversations; sending ??= (async () => {
    while (newest) { const body = { op: 'live', ...held, conversations: newest }; newest = null; await call(body).catch(() => {}); }
  })().finally(() => { sending = null; }); };
  let error;
  try {
    await runBusinessTest({ snapshot: run.snapshot, scenarioIds: run.scenarioIds, model, log, onLive, onResult: async result => !(await keep(call, { op: 'report', ...held, result })).cancel });
    if (model.stopped) error = model.stopped;
  } catch (failure) { log(failure.message); error = /^(atest_[a-z_]+|import_differs|panel_\d+|scenario_unknown|snapshot_altered)/.exec(failure.message)?.[0] ?? 'runner_error'; }
  finally { clearInterval(beat); await sending; }
  await keep(call, { op: 'finish', ...held, costUsd: Number(model.usd.toFixed(6)), ...(error ? { error: error.replace(/[^a-z0-9_:.-]/gi, '_').slice(0, 60) } : {}) });
  log(`Mbaroi: $${model.usd.toFixed(4)}${error ? `, ${error}` : ''}`);
  return true;
}

if (import.meta.filename === process.argv[1]) {
  const gate = process.env.ATEST_BARRIER === 'container', setting = name => readFileSync(KEY_FILE, 'utf8').match(new RegExp(`^${name}=(\\S+)$`, 'm'))?.[1];
  const key = gate ? 'held-by-the-gate' : testKey();
  const call = gate ? panel({ url: GATE, token: 'held-by-the-gate'.repeat(2) }) : panel({ url: setting('ATEST_PANEL_URL') ?? 'https://www.agjenti.app', token: setting('ATEST_RUNNER_TOKEN') });
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout.trim();
  const commit = gate ? (process.env.SOURCE_COMMIT ?? 'server').slice(0, 8) : `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? '+ndryshime' : ''}`;
  for (const { testRunId, orphaned } of leftovers()) if (orphaned) destroyRun(testRunId); // Of a runner that was closed mid-test.
  log(`Gati, kodi ${commit}. Lëre hapur; testet nisen nga paneli. Ctrl+C për ta mbyllur.`);
  for (let quiet = null; ; ) {
    try { const worked = await takeOne(call, { key, commit, ...(gate ? { upstream: GATE } : {}) }); quiet = null; if (!worked) await wait(10_000); }
    catch (error) { if (quiet !== error.message) log(`Paneli nuk u arrit (${error.message}); provoj sërish.`); quiet = error.message; await wait(30_000); }
  }
}
