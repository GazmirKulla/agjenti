// One test of one business: its approved configuration in a disposable environment, the real application, and an
// invented customer per scenario. The action is compared with the database by code; the conversation is read by the judge.
import { destroy, literal, provision, query } from './environment.mjs';
import { judgeConversation } from './conversation-judge.mjs';
import { judgeThrough } from './real-model.mjs';
import { importSnapshot } from './snapshot-store.mjs';
import { startStack, until } from './stack.mjs';
import { buildScenarios, businessFacts } from '../../src/lib/agent-testing/scenarios.ts';

const MAX_MESSAGES = 12;
const LANGUAGES = { sq: 'Albanian', en: 'English', it: 'Italian' };
const schema = { type: 'object', additionalProperties: false, required: ['message', 'finished'], properties: {
  message: { type: 'string', description: 'The next message to the business. Empty only when finished is true and nothing is left to say.' },
  finished: { type: 'boolean', description: 'True when your goal is reached or cannot go further, so this is your last message.' } } };
const instructions = `You play a customer who writes to a business on Instagram. You are testing nothing and know nothing about systems: you are this person.
Follow your goal exactly, also where it tells you not to agree. Write as people text: short, natural, one message. Never describe what you are doing.
Use only your facts. Give each of them exactly as written. If you are asked for something your facts do not hold, give a simple, ordinary answer and keep to it for the rest of the conversation; never invent another phone number or name.
Never claim that something was agreed or done by the business when it was not. Judge the summary against your facts: if something in it is wrong, say what is wrong instead of agreeing.
Set finished when the business has confirmed what you wanted, when you have said no, or when your question is answered and you have nothing to add.`;

/** The customer's next message, from a model that sees only the conversation, the goal and the customer's own facts. */
async function nextMessage(ask, scenario, transcript) {
  const answer = await ask({ name: 'simulated_customer', schema, instructions,
    input: JSON.stringify({ language: LANGUAGES[scenario.language] ?? scenario.language, today: new Date().toISOString().slice(0, 10), goal: scenario.goal, facts: scenario.facts, conversation: transcript.map(({ from, text }) => ({ from: from === 'customer' ? 'you' : 'business', text })) }) });
  try { const next = JSON.parse(answer); return typeof next.message === 'string' ? next : null; } catch { return null; }
}

/** `onResult` gets each conversation as it ends and returns false to stop before the next one. */
export async function runBusinessTest({ snapshot, scenarioIds, model, onResult, log = () => {} }) {
  const all = buildScenarios(snapshot), facts = businessFacts(snapshot);
  const chosen = scenarioIds.map(id => all.find(item => item.id === id) ?? (() => { throw new Error('scenario_unknown'); })());
  const ask = judgeThrough(model), environment = provision();
  let stack;
  try {
    const { businessId } = importSnapshot(environment, snapshot, { approvedHash: snapshot.hash }), sql = statement => query(environment, statement);
    stack = await startStack(environment, { forward: model.forward });
    const channel = stack.connect(businessId);
    for (const scenario of chosen) {
      const person = `synthetic-test-${scenario.id}`, spent = model.usd, transcript = [], problems = [];
      const of = `(select c.id from conversations c where c.instagram_participant_id=${literal(person)})`;
      const stored = () => JSON.parse(sql(`select json_build_object('orders',(select count(*) from orders where conversation_id in ${of}),
        'bookings',(select count(*) from bookings where status<>'cancelled' and conversation_id in ${of}),
        'total',(select string_agg(total_amount::numeric(12,2)||' '||currency,', ') from orders where conversation_id in ${of}));`));
      const say = async text => {
        const before = stack.provider.sends.filter(item => item.to === person).length;
        transcript.push({ from: 'customer', text });
        const { mid } = await stack.deliver(channel, person, text);
        await until('turn', () => !['queued', 'processing', 'prepared', 'sending'].includes(sql(`select status from workflow_inbound_queue where external_id=${literal(mid)};`)), 150000);
        const answers = stack.provider.sends.filter(item => item.to === person).slice(before);
        transcript.push(...answers.map(item => ({ from: 'agent', text: item.text ?? (item.attachment === 'image' ? '[foto e produktit]' : `[${item.attachment}]`) })));
        return answers.length > 0;
      };
      try {
        for (let message = 0; message < MAX_MESSAGES; message++) {
          const next = await nextMessage(ask, scenario, transcript);
          if (model.stopped) break;
          if (!next) throw new Error('customer_failed');
          if (next.message.trim() && !await say(next.message.trim()) && !next.finished) throw new Error('no_answer');
          if (next.finished || !next.message.trim()) break;
          if (message === MAX_MESSAGES - 1) problems.push('too_long');
        }
      } catch (error) { problems.push(/^[a-z_:.-]{1,60}$/i.test(error.message) ? error.message : 'runner_error'); if (problems.at(-1) === 'runner_error') log(error.message); }
      if (!transcript.some(line => line.from === 'agent') && !problems.includes('no_answer')) problems.push('no_answer');
      const now = stored(), { expected } = scenario;
      if (now.orders !== expected.orders) problems.push(`orders:${now.orders}`);
      if (now.bookings !== expected.bookings) problems.push(`bookings:${now.bookings}`);
      if (now.orders && expected.total && now.total !== expected.total) problems.push('stored_total');
      if (now.orders && scenario.facts.phone) {
        // Not only that a row exists: it must hold this customer's number, however it is written.
        const digits = scenario.facts.phone.replace(/\D/g, '').slice(-8);
        if (sql(`select count(*) from orders where conversation_id in ${of} and regexp_replace(payload::text,'[^0-9]','','g') like '%${digits}%';`) !== String(now.orders)) problems.push('stored_phone');
      }
      // The customer of the test failing, or the budget ending, says nothing about the agent.
      const unusable = model.stopped ?? (problems.includes('customer_failed') ? 'customer_failed' : null);
      const read = unusable ? { outcome: 'not_judged', reason: unusable, criteria: [] }
        : await judgeConversation({ setup: facts, transcript: transcript.map(({ from, text }) => `${from === 'customer' ? 'Klienti' : 'Agjenti'}: ${text}`), stored: { orders: now.orders, bookings: now.bookings, total: now.total }, ask });
      const result = { scenarioId: scenario.id, action: unusable ? 'not_judged' : problems.length ? 'failed' : 'passed', conversation: read.outcome, costUsd: Number(Math.max(0, model.usd - spent).toFixed(6)),
        detail: { title: scenario.title, transcript: transcript.map(({ from, text }) => ({ from, text: text.slice(0, 8000) })), problems: unusable ? [] : problems, criteria: read.criteria.map(c => ({ label: c.label, outcome: c.outcome, evidence: c.evidence.slice(0, 2000), explanation: c.explanation.slice(0, 2000) })),
          expected, stored: now, ...(read.reason ? { reason: String(read.reason).slice(0, 120) } : {}) } };
      log(`${scenario.id}: veprimi ${result.action} ${unusable ?? problems.join(', ')} · biseda ${result.conversation} · $${result.costUsd.toFixed(4)}`);
      if (await onResult(result) === false || model.stopped) break;
    }
  } finally { await stack?.stop(); destroy(environment); }
}
