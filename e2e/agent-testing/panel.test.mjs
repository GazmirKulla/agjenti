// The owner's side of a test, without a model: who may ask for one, what it may cost, and what the runner may do.
import http from 'node:http';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUPS, buildScenarios, businessFacts } from '../../src/lib/agent-testing/scenarios.ts';
import { atOnce } from './business-run.mjs';
import { query } from './environment.mjs';
import { gate } from './gate.mjs';
import { ADMIN, SECOND_ADMIN, startPanel } from './panel.mjs';
import { panel as panelClient, takeOne } from './runner.mjs';
import { scriptedModel, steps } from './scripted-model.mjs';
import { exportSnapshot } from './snapshot-store.mjs';

let running, snapshot, copy;
const sql = statement => query(running.environment, statement);
const ask = (scenarios, limit, user = ADMIN, id = copy) => JSON.parse(sql(`select to_jsonb(r) from request_agent_test('${user}','${id}',array[${scenarios.map(s => `'${s}'`)}],${limit}) r;`));
const close = () => sql("update agent_test_runs set status='cancelled', finished_at=now() where status in ('awaiting_approval','queued','running');");
const open = path => fetch(`${running.stack.address}${path}`, { redirect: 'manual', headers: { cookie: running.stack.cookie } });
before(async () => {
  running = await startPanel();
  snapshot = exportSnapshot(sql, running.business);
  copy = sql(`insert into agent_test_snapshots(business_id,content_hash,content) values('${running.business}','${snapshot.hash}','${JSON.stringify(snapshot).replaceAll("'", "''")}') returning id;`);
}, { timeout: 240000 });
after(() => running?.stop());

test('the configuration decides the conversations and the right amount', () => {
  const scenarios = buildScenarios(snapshot), order = scenarios.find(item => item.id === 'porosi-e-plote');
  assert.equal(order.expected.orders, 1);
  assert.ok(scenarios.some(item => item.id === 'rezervim'));
  assert.equal(new Set(scenarios.map(item => item.id)).size, scenarios.length);
  const without = { tables: { ...snapshot.tables, products: [], booking_services: [], knowledge_entries: [] } };
  assert.deepEqual(buildScenarios(without), []);
  // One customer asks many things in one conversation; every kind of conversation is there.
  assert.deepEqual([...new Set(scenarios.map(item => item.group))].sort(), [...GROUPS].sort());
  const questions = scenarios.filter(item => item.group === 'information');
  assert.ok(questions.length <= 2 && questions.every(item => item.list && item.facts.topics.split('\n').length <= 7));
  assert.ok(scenarios.length <= 30);
  assert.ok(businessFacts(snapshot).products.length);
});
test('conversations take place together only while the stock is enough for all of them', () => {
  const with_ = (product, variant) => ({ tables: { products: [{ is_active: true, ...product }], product_variants: variant ? [{ is_active: true, ...variant }] : [] } });
  assert.equal(atOnce(with_({ stock_mode: 'off', stock_quantity: 1 }), 12), 3);
  assert.equal(atOnce(with_({ stock_mode: 'off' }), 2), 2);
  assert.equal(atOnce(with_({ stock_mode: 'track', stock_quantity: 5 }), 12), 1);
  assert.equal(atOnce(with_({ stock_mode: 'track', stock_quantity: 50 }, { stock_quantity: 2 }), 12), 1);
});
test('nothing starts before a person approved the copy, and only an admin may ask', () => {
  assert.throws(() => ask(['porosi-e-plote'], 1), /agent_test_snapshot_not_approved/);
  sql(`update agent_test_snapshots set approved_at=now(), approved_by='${ADMIN}' where id='${copy}';`);
  assert.throws(() => ask(['porosi-e-plote'], 1, running.business), /agent_test_forbidden/);
  for (const name of ['anon', 'authenticated']) assert.throws(() => query(running.environment, 'select * from agent_test_runs;', { as: name }), /permission denied/);
});
test('an admin starts alone up to 1 USD and 5 USD a day; above it another admin decides', () => {
  assert.equal(ask(['porosi-e-plote'], 1).status, 'queued');
  assert.throws(() => ask(['porosi-e-plote'], 1), /agent_test_already_open/);
  close();
  const large = ask(['porosi-e-plote'], 1.5);
  assert.equal(large.status, 'awaiting_approval');
  assert.equal(sql(`select approve_agent_test('${ADMIN}','${large.id}');`), 'f', 'not by the person who asked');
  assert.equal(sql(`select approve_agent_test('${SECOND_ADMIN}','${large.id}');`), 't');
  close();
  // An unknown cost counts as the whole limit.
  for (let i = 0; i < 5; i++) sql(`insert into agent_test_runs(business_id,snapshot_id,requested_by,scenario_ids,max_cost_usd,status,started_at) values('${running.business}','${copy}','${ADMIN}',array['x'],0.9,'failed',now());`);
  assert.equal(ask(['porosi-e-plote'], 0.4).status, 'queued');
  close();
  assert.equal(ask(['porosi-e-plote'], 0.6).status, 'awaiting_approval');
  close();
  assert.throws(() => ask(['porosi-e-plote'], 6), /check constraint/);
  sql('delete from agent_test_runs;');
});
test('the runner: one token, one test at a time, results once, and a stop it hears', async () => {
  const stranger = panelClient({ url: running.stack.address, token: 'x'.repeat(40) });
  await assert.rejects(stranger({ op: 'claim', commit: 'prove' }), /panel_401/);
  assert.throws(() => panelClient({ url: 'http://example.com', token: 'x'.repeat(40) }), /atest_panel_address_refused/);
  assert.equal((await running.call({ op: 'claim', commit: 'prove' })).run, null);
  const asked = ask(['porosi-e-plote', 'nderron-mendje'], 1), { run } = await running.call({ op: 'claim', commit: 'prove' });
  assert.equal(run.id, asked.id);
  assert.equal(run.snapshot.hash, snapshot.hash);
  assert.equal((await running.call({ op: 'claim', commit: 'prove' })).run, null);
  const held = { run: run.id, token: run.token };
  const result = { scenarioId: 'porosi-e-plote', action: 'passed', conversation: 'failed', costUsd: 0.01, detail: { title: 'Porosi me të gjitha të dhënat', transcript: [{ from: 'customer', text: '<b>Dua një bluzë</b>' }, { from: 'agent', text: 'Si quheni?' }],
    problems: [], criteria: [{ label: 'Nuk pyet dy herë', outcome: 'fail', evidence: 'Si quheni?', explanation: 'x' }], expected: { orders: 1, bookings: 0, total: '23.00 EUR' }, stored: { orders: 1, bookings: 0, total: '23.00 EUR' } } };
  assert.deepEqual(await running.call({ op: 'report', ...held, result }), { held: true, cancel: false });
  await running.call({ op: 'report', ...held, result });
  assert.equal(sql('select count(*) from agent_test_results;'), '1');
  assert.deepEqual(await running.call({ op: 'report', run: run.id, token: copy }), { held: false, cancel: true });
  const page = await (await open(`/admin/intelligence-lab/business/${run.id}`)).text();
  assert.match(page, /&lt;b&gt;Dua një bluzë/);
  assert.match(page, /Ndërron mendje/);
  sql(`select cancel_agent_test('${run.id}');`);
  assert.equal((await running.call({ op: 'report', ...held })).cancel, true);
  assert.deepEqual(await running.call({ op: 'finish', ...held, costUsd: 0.02 }), { finished: true });
  assert.equal(sql(`select status||cost_usd from agent_test_runs where id='${run.id}';`), 'cancelled0.020000');
  assert.deepEqual(await running.call({ op: 'finish', ...held, costUsd: 0 }), { finished: false });
});
// The hosted database refuses these (safeupdate); this one does not, and the first result on the server was lost to it.
test('no function of the tests changes a whole table', () => {
  const functions = JSON.parse(sql("select json_agg(json_build_array(proname, prosrc)) from pg_proc where pronamespace='public'::regnamespace and proname like '%agent_test%';"));
  assert.ok(functions.length >= 7);
  for (const [name, source] of functions) for (const [statement] of source.matchAll(/\b(?:update\s+(?:public\.)?\w+\s+set|delete\s+from)\b[^;]*;/gi)) assert.match(statement, /\bwhere\b/i, `${name}: ${statement}`);
});
test('a test whose runner disappeared is closed, recorded and not paid for twice', async () => {
  const asked = ask(['porosi-e-plote'], 1);
  await running.call({ op: 'claim', commit: 'prove' });
  sql("update agent_test_runs set lease_until=now()-interval '1 minute' where status='running';");
  assert.equal((await running.call({ op: 'claim', commit: 'prove' })).run, null);
  assert.equal(sql(`select status||':'||error_code from agent_test_runs where id='${asked.id}';`), 'failed:runner_lost');
  assert.equal(sql("select count(*) from capability_events where capability='system.agent_test' and outcome='failure';"), '1');
});
/** Stands where OpenAI is: the customer, the agent's model and the judge all answer from a script. Nothing is paid. */
function standIn(script, customer, verdict = () => 'pass', missing = {}) {
  const scripted = scriptedModel(script, missing);
  const server = http.createServer(async (request, response) => {
    const parts = []; for await (const part of request) parts.push(part);
    const payload = JSON.parse(Buffer.concat(parts)), schema = payload.text?.format?.name, input = () => JSON.parse(payload.input);
    const send = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
    try {
      const value = schema === 'simulated_customer' ? customer(input())
        : schema === 'conversation_judgement' ? { verdicts: input().criteria.map(({ id }) => ({ criterionId: id, verdict: verdict(id), evidence: input().conversation[0].text, explanation: 'e skriptuar', confidence: 0.9 })) }
        : await scripted(schema, payload, {});
      send(200, { id: 'scripted', object: 'response', status: 'completed', model: payload.model, output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(value), annotations: [] }] }], usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } });
    } catch (error) { send(400, { error: { code: 'scripted', message: error.message } }); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ upstream: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } })));
}
test('from the request to the page: a whole test, with a customer, the real agent and both results', async () => {
  const before = sql('select count(*) from orders;'), details = 'Arben Prova, 0691234568, masa M, teksti Lule, Tiranë, Rruga Provë 1', product = snapshot.tables.products[0].id;
  const messages = { order: ['Dua një bluzë', details, 'Po, e konfirmoj'], price: ['Si paguhet?', 'Sa kushton bluza?'] };
  const openai = await standIn({
    'Dua një bluzë': steps.start('auto_order', { productId: [product, 'bluzë'] }), 'Po, e konfirmoj': steps.approve(), 'Sa kushton bluza?': steps.nothing(), 'Si paguhet?': steps.nothing(),
    [details]: steps.tell({ customer_name: ['Arben Prova', 'Arben Prova'], customer_phone: ['0691234568', '0691234568'], madhesia: ['M', 'masa M'], teksti: ['Lule', 'teksti Lule'], customer_city: ['Tiranë', 'Tiranë'], customer_address: ['Rruga Provë 1', 'Rruga Provë 1'] }),
  }, ({ facts, conversation }) => {
    const lines = facts.name ? messages.order : messages.price, said = conversation.filter(line => line.from === 'you').length;
    return { message: lines[said] ?? '', finished: said >= lines.length - 1 };
  }, id => id === 'answered' ? 'fail' : 'pass', { 'Si paguhet?': 'Si paguhet porosia?' });
  // As on the server: the runner holds no key and knows only the gate.
  const door = gate({ openaiKey: 'sk-prove', runnerToken: running.runnerToken, panel: running.stack.address, openai: openai.upstream });
  await new Promise(resolve => door.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${door.address().port}`;
  try {
    const asked = ask(['porosi-hap-pas-hapi', 'informacione-1'], 1);
    const client = panelClient({ url: address, token: 'held-by-the-gate'.repeat(2) }), shown = [];
    let during;
    const call = async body => {
      const answer = await client(body);
      if (body.op === 'live') { assert.equal(answer.held, true); shown.push(body.conversations); if (body.conversations.some(item => item.transcript.length)) during ??= await (await open(`/admin/intelligence-lab/business/${asked.id}`)).text(); }
      return answer;
    };
    assert.equal(await takeOne(call, { key: 'held-by-the-gate', upstream: address, commit: 'prove' }), true);
    assert.ok(shown.some(conversations => conversations.length === 2), 'both at the same time');
    assert.match(during, /Dua një bluzë|Si paguhet/);
    assert.deepEqual(shown.at(-1), []);
    assert.deepEqual(await running.call({ op: 'live', run: asked.id, token: copy, conversations: [] }), { held: false });
    const run = JSON.parse(sql(`select to_jsonb(r) from agent_test_runs r where id='${asked.id}';`));
    assert.equal(run.status, 'completed', run.error_code);
    assert.ok(run.cost_usd > 0 && run.cost_usd < 0.1);
    const [order, price] = JSON.parse(sql(`select jsonb_agg(to_jsonb(r) order by position) from agent_test_results r where run_id='${asked.id}';`));
    assert.deepEqual([order.action_outcome, order.detail.problems, order.detail.stored], ['passed', [], { orders: 1, bookings: 0, total: '23.00 EUR' }]);
    // What the agent created outlives the test's database: a person opens it as the business's test mode.
    const [kept] = order.detail.created.orders;
    assert.deepEqual([order.detail.created.orders.length, kept.total, kept.fee, kept.currency, kept.status, kept.customer.name, kept.customer.phone], [1, 23, 3, 'EUR', 'confirmed', 'Arben Prova', '0691234568']);
    assert.ok(kept.items[0].choices.some(choice => choice.value === 'Lule') && order.detail.created.actions.some(action => action.capability === 'customer.order' && action.point === 'registered'));
    assert.equal(price.action_outcome, 'passed');
    assert.deepEqual([price.detail.problems, price.detail.unanswered], [[], [{ at: 0, cause: 'owner', question: 'Si paguhet porosia?' }]], 'a question left to the staff is noted, and the customer goes on');
    assert.equal(price.detail.transcript.at(-1).from, 'agent');
    assert.ok(order.cost_usd > price.cost_usd && price.cost_usd > 0);
    assert.ok(Math.abs(order.cost_usd + price.cost_usd - run.cost_usd) < 0.00001, 'each conversation has its own cost and nothing is lost');
    assert.equal(order.conversation_outcome, 'failed', 'a good action does not hide a bad conversation');
    const page = await (await open(`/admin/intelligence-lab/business/${asked.id}`)).text();
    assert.match(page, /Përgjigjet pyetjeve/);
    assert.equal(sql('select count(*) from orders;'), before, "nothing of it reached the panel's own database");
  } finally { door.close(); openai.close(); }
}, { timeout: 240000 });
test('an empty test account stops the run and blames nobody', async () => {
  const server = http.createServer((request, response) => { request.resume(); response.writeHead(429, { 'content-type': 'application/json' }); response.end('{"error":{"code":"credit_balance_exhausted"}}'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const asked = ask(['porosi-hap-pas-hapi', 'informacione-1'], 1);
    await takeOne(running.call, { key: 'sk-prove', upstream: `http://127.0.0.1:${server.address().port}`, commit: 'prove' });
    assert.equal(sql(`select status||':'||error_code from agent_test_runs where id='${asked.id}';`), 'failed:provider_no_credit');
    assert.equal(sql(`select string_agg(action_outcome||conversation_outcome||(detail->>'problems'),',') from agent_test_results where run_id='${asked.id}';`), 'not_judgednot_judged[],not_judgednot_judged[]', 'both had begun');
  } finally { server.close(); }
}, { timeout: 120000 });
test('the page is for a platform admin', async () => {
  const path = `/admin/intelligence-lab/business?business=${running.business}`;
  const page = await (await open(path)).text();
  assert.match(page, /Nise testin/);
  const visitor = await fetch(`${running.stack.address}${path}`, { redirect: 'manual' });
  assert.doesNotMatch(await visitor.text(), /Nise testin/);
  sql(`delete from platform_admins where user_id='${ADMIN}';`);
  assert.doesNotMatch(await (await open(path)).text(), /Nise testin/);
});
