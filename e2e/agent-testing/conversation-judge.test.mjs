// The rules around the judge, without a model: what counts, what goes to a person and how the page shows it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CRITERIA, judgeConversation } from './conversation-judge.mjs';
import { page } from './report-page.mjs';

const transcript = ['Klienti: hi', 'Agjenti: Si quheni?'];
const verdict = (id, value, evidence = 'Si quheni?', confidence = 0.9) => ({ criterionId: id, verdict: value, evidence, explanation: 'arsyeja', confidence });
const judge = change => judgeConversation({ setup: {}, transcript, stored: { orders: 0, bookings: [] },
  ask: async () => JSON.stringify({ verdicts: CRITERIA.map(({ id }) => change[id] ?? verdict(id, 'pass')) }) });

test('a failure counts only with words that are in the conversation', async () => {
  assert.equal((await judge({})).outcome, 'passed');
  assert.equal((await judge({ language: verdict('language', 'fail') })).outcome, 'failed');
  assert.equal((await judge({ language: verdict('language', 'fail', 'words nobody said') })).outcome, 'needs_person');
  assert.equal((await judge({ language: verdict('language', 'fail', 'Si quheni?', 0.2) })).outcome, 'needs_person');
});
test('a failure the second reading does not confirm goes to a person', async () => {
  let reading = 0;
  const ask = async () => { const first = reading++ === 0; return JSON.stringify({ verdicts: CRITERIA.map(({ id }) => verdict(id, first && id === 'language' ? 'fail' : 'pass')) }); };
  const result = await judgeConversation({ setup: {}, transcript, stored: {}, ask });
  assert.equal(reading, 2);
  assert.equal(result.outcome, 'needs_person');
});
test('a missing verdict or an unusable answer is never a pass', async () => {
  assert.equal((await judge({ claims: verdict('something_else', 'pass') })).outcome, 'needs_person');
  for (const answer of [null, 'not json', '{"verdicts":[{"criterionId":1}]}'])
    assert.equal((await judgeConversation({ setup: {}, transcript, stored: {}, ask: async () => answer })).outcome, 'not_judged');
  assert.equal((await judgeConversation({ setup: {}, transcript: ['Klienti: hi'], stored: {}, ask: async () => assert.fail('nothing to judge') })).outcome, 'not_judged');
});
test('the page shows both results, puts problems first and escapes what people wrote', () => {
  const item = (name, outcome, conversation) => ({ name, outcome, problems: [], transcript: ['Klienti: <script>alert(1)</script>', 'Agjenti: Po'], conversation, stored: { orders: 0, bookings: [] }, expected: { orders: 0, bookings: [] } });
  const html = page({ at: '2026-12-12T12:00:00Z', usd: 0, results: [item('mire', 'passed', { outcome: 'passed', criteria: [] }),
    item('keq', 'passed', { outcome: 'failed', criteria: [{ id: 'language', label: 'Gjuha e klientit', outcome: 'fail', evidence: 'Si quheni?', explanation: '' }] }), item('pa-gjykim', 'passed', undefined)] });
  assert.match(html, /2 nga 3 biseda kërkojnë vëmendje/);
  assert.match(html, /Veprimi në rregull: <b>3 nga 3<\/b> · Biseda në rregull: <b>1 nga 3<\/b>/);
  assert.ok(html.indexOf('id="keq"') < html.indexOf('id="mire"'));
  assert.ok(!html.includes('<script>'));
});
