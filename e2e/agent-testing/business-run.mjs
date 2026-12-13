// One test of one business: its approved configuration in a disposable environment, the real application, and an
// invented customer per scenario. The action is compared with the database by code; the conversation is read by the judge.
import { destroy, literal, provision, query } from './environment.mjs';
import { createdRecords } from './created-records.mjs';
import { judgeConversation } from './conversation-judge.mjs';
import { judgeThrough } from './real-model.mjs';
import { importSnapshot } from './snapshot-store.mjs';
import { startStack, until } from './stack.mjs';
import { buildScenarios, businessFacts } from '../../src/lib/agent-testing/scenarios.ts';

const MAX_MESSAGES = 16;
// Conversations at the same time. The container has two processors and most of a turn is waiting for the model; with many
// more, a late answer would be the machine's and count as the agent's.
const AT_ONCE = 3;
const LANGUAGES = { sq: 'Albanian', en: 'English', it: 'Italian' };
const schema = { type: 'object', additionalProperties: false, required: ['message', 'finished'], properties: {
  message: { type: 'string', description: 'The next message to the business. Empty only when finished is true and nothing is left to say.' },
  finished: { type: 'boolean', description: 'True when your goal is reached or cannot go further, so this is your last message.' } } };
const instructions = `You play a customer who writes to a business on Instagram. You are testing nothing and know nothing about systems: you are this person.
Follow your goal exactly, also where it tells you not to agree. Write as people text: short, natural, one message. Never describe what you are doing.
Use only your facts. Give each of them exactly as written. If you are asked for something your facts do not hold, give a simple, ordinary answer and keep to it for the rest of the conversation; never invent another phone number or name.
Never claim that something was agreed or done by the business when it was not. Judge the summary against your facts: if something in it is wrong, say what is wrong instead of agreeing.
If your last message got no answer, write once more as a person would, or go on to the next thing you wanted.
Set finished when the business has said that what you wanted is done, when you have said no, or when your questions are answered and you have nothing to add. A question, a correction or an agreement waits for an answer, so it is never your last message.`;

/** The customer's next message, from a model that sees only the conversation, the goal and the customer's own facts. */
async function nextMessage(ask, scenario, transcript) {
  const answer = await ask({ name: 'simulated_customer', schema, instructions,
    input: JSON.stringify({ language: LANGUAGES[scenario.language] ?? scenario.language, today: new Date().toISOString().slice(0, 10), goal: scenario.goal, facts: scenario.facts, conversation: transcript.map(({ from, text }) => ({ from: from === 'customer' ? 'you' : 'business', text })) }) });
  try { const next = JSON.parse(answer); return typeof next.message === 'string' ? next : null; } catch { return null; }
}

/** Why a customer's message got no answer, from what the server stored about it; and the question it left to the owner. */
function silence(sql, of, seen) {
  const [link, question] = sql(`select k.id||' '||r.question from knowledge_request_conversations k join knowledge_requests r on r.id=k.request_id where k.status='waiting' and k.conversation_id in ${of} order by k.updated_at desc, k.created_at desc limit 1;`).split(/ (.*)/s);
  if (question) { const fresh = !seen.has(link); seen.add(link); return { cause: 'owner', question, fresh }; }
  const status = sql(`select case when bool_or(handoff_requested) then 'staff' else (array_agg(status order by id desc))[1] end from workflow_inbound_queue where conversation_id in ${of};`);
  return { cause: ['staff', 'failed', 'uncertain'].includes(status) ? status : 'none' };
}

/** Conversations share the business's stock: where it may not be enough for all, they take place one after the other. */
export const atOnce = ({ tables }, count) => [...tables.products.filter(row => row.stock_mode !== 'off'), ...tables.product_variants]
  .some(row => row.is_active !== false && row.stock_quantity !== null && row.stock_quantity !== undefined && Number(row.stock_quantity) < count) ? 1 : Math.min(AT_ONCE, count);

/**
 * `onResult` gets each conversation as it ends and returns false to start no other; `onLive` gets those taking place,
 * at every message.
 */
export async function runBusinessTest({ snapshot, scenarioIds, model, onResult, onLive = () => {}, log = () => {} }) {
  const all = buildScenarios(snapshot), facts = businessFacts(snapshot);
  const chosen = scenarioIds.map(id => all.find(item => item.id === id) ?? (() => { throw new Error('scenario_unknown'); })());
  const environment = provision(), open = new Map();
  const show = () => onLive([...open.values()].map(({ scenarioId, waitsFor, transcript }) => ({ scenarioId, waitsFor, transcript: transcript.map(({ from, text }) => ({ from, text: text.slice(0, 8000) })) })));
  /** The application's calls do not name a conversation: one that holds a customer's current words is that customer's, another is shared. */
  const forward = async (route, payload) => {
    const waiting = [...open.values()].filter(item => item.waitsFor === 'agent'), content = JSON.stringify(payload);
    const theirs = waiting.filter(item => content.includes(JSON.stringify(JSON.stringify(item.said).slice(1, -1)).slice(1, -1)) || content.includes(JSON.stringify(item.said).slice(1, -1)));
    const answer = await model.forward(route, payload), payers = theirs.length ? theirs : waiting;
    for (const item of payers) item.usd += (answer.usd ?? 0) / payers.length;
    return answer;
  };
  let stack;
  try {
    const { businessId } = importSnapshot(environment, snapshot, { approvedHash: snapshot.hash }), sql = statement => query(environment, statement);
    stack = await startStack(environment, { forward });
    const channel = stack.connect(businessId);
    const converse = async scenario => {
      const person = `synthetic-test-${scenario.id}`, transcript = [], problems = [], unanswered = [], asked = new Set(), conversation = { scenarioId: scenario.id, waitsFor: 'customer', said: '', transcript, usd: 0 };
      // As on Instagram: the account has a name, and the business's own setting decides whether an order starts with it.
      stack.provider.accounts.set(person, { username: person.replace('synthetic-test-', 'prove.'), name: scenario.facts.name ?? 'Klea Prova' });
      const phase = waitsFor => { conversation.waitsFor = waitsFor; show(); };
      const ask = judgeThrough({ forward: async (...request) => { const answer = await model.forward(...request); conversation.usd += answer.usd ?? 0; return answer; } });
      open.set(scenario.id, conversation); show();
      const of = `(select c.id from conversations c where c.instagram_participant_id=${literal(person)})`;
      const stored = () => JSON.parse(sql(`select json_build_object('orders',(select count(*) from orders where conversation_id in ${of}),
        'bookings',(select count(*) from bookings where status<>'cancelled' and conversation_id in ${of}),
        'total',(select string_agg(total_amount::numeric(12,2)||' '||currency,', ') from orders where conversation_id in ${of}));`));
      const withStaff = () => sql(`select (exists(select 1 from capability_events where capability in ('customer.escalation','customer.handoff') and point in ('handed_off','notified') and conversation_id in ${of}) or exists(select 1 from workflow_inbound_queue where handoff_requested and conversation_id in ${of}))::text;`) === 'true';
      const say = async text => {
        const before = stack.provider.sends.filter(item => item.to === person).length;
        transcript.push({ from: 'customer', text });
        conversation.said = text; phase('agent');
        const { mid } = await stack.deliver(channel, person, text);
        await until('turn', () => !['queued', 'processing', 'prepared', 'sending'].includes(sql(`select status from workflow_inbound_queue where external_id=${literal(mid)};`)), 150000, 400);
        const answers = stack.provider.sends.filter(item => item.to === person).slice(before);
        transcript.push(...answers.map(item => ({ from: 'agent', text: item.text ?? (item.attachment === 'image' ? '[foto e produktit]' : `[${item.attachment}]`) })));
        phase('customer');
        return answers.length > 0;
      };
      try {
        for (let message = 0; message < MAX_MESSAGES; message++) {
          const next = await nextMessage(ask, scenario, transcript);
          if (model.stopped) break;
          if (!next) throw new Error('customer_failed');
          if (next.message.trim() && !await say(next.message.trim())) {
            const { cause, question, fresh } = silence(sql, of, asked);
            // A last “thank you” needs no answer; a question left to the owner does.
            if (!next.finished || fresh) unanswered.push({ at: transcript.length - 1, cause, ...(question ? { question: question.slice(0, 500) } : {}) });
            // Nobody answers any more, or the customer tried twice: they leave. A list of questions goes on.
            if (cause !== 'owner' || !scenario.list && unanswered.at(-2)?.at === transcript.length - 2) break;
          } else if (scenario.expected.staff && withStaff()) break; // The person of the business has it now.
          if (next.finished || !next.message.trim()) break;
          if (message === MAX_MESSAGES - 1) problems.push('too_long');
        }
      } catch (error) { problems.push(/^[a-z_:.-]{1,60}$/i.test(error.message) ? error.message : 'runner_error'); if (problems.at(-1) === 'runner_error') log(error.message); }
      // The business chose that its staff answers what the agent does not know: that wait is noted, not held against the agent.
      const left = [...new Set(unanswered.flatMap(item => item.cause === 'owner' ? item.question : []))];
      for (const cause of new Set(unanswered.map(item => item.cause))) if (cause !== 'owner') problems.push(cause === 'none' ? 'no_answer' : `no_answer:${cause}`);
      if (!transcript.some(line => line.from === 'agent') && !unanswered.length) problems.push('no_answer');
      if (scenario.expected.staff && !withStaff()) problems.push('staff:0');
      const now = stored(), { expected } = scenario;
      const stopped = left.length > 0 && !problems.length && now.orders + now.bookings < expected.orders + expected.bookings;
      if (now.orders !== expected.orders && !stopped) problems.push(`orders:${now.orders}`);
      if (now.bookings !== expected.bookings && !stopped) problems.push(`bookings:${now.bookings}`);
      if (now.orders && expected.total && now.total !== expected.total) problems.push('stored_total');
      if (now.orders && scenario.facts.phone) {
        // Not only that a row exists: it must hold this customer's number, however it is written.
        const digits = scenario.facts.phone.replace(/\D/g, '').slice(-8);
        if (sql(`select count(*) from orders where conversation_id in ${of} and regexp_replace(payload::text,'[^0-9]','','g') like '%${digits}%';`) !== String(now.orders)) problems.push('stored_phone');
      }
      // The customer of the test failing, or the budget ending, says nothing about the agent.
      const unusable = model.stopped ?? (problems.includes('customer_failed') ? 'customer_failed' : null);
      phase('judge');
      const read = unusable ? { outcome: 'not_judged', reason: unusable, criteria: [] }
        : await judgeConversation({ setup: facts, transcript: transcript.map(({ from, text }) => `${from === 'customer' ? 'Klienti' : 'Agjenti'}: ${text}`), stored: { orders: now.orders, bookings: now.bookings, total: now.total, ...(left.length ? { leftToStaff: left } : {}) }, ask });
      // Read last: what the server records after its answer is there by now. Without it the conversation still counts.
      let created;
      try { created = createdRecords(sql, of); } catch (error) { log(`${scenario.id}: created_unread ${error.message}`); }
      const result = { scenarioId: scenario.id, action: unusable || stopped ? 'not_judged' : problems.length ? 'failed' : 'passed', conversation: read.outcome, costUsd: Number(conversation.usd.toFixed(6)),
        detail: { title: scenario.title, transcript: transcript.map(({ from, text }) => ({ from, text: text.slice(0, 8000) })), problems: unusable ? [] : problems, criteria: read.criteria.map(c => ({ label: c.label, outcome: c.outcome, evidence: c.evidence.slice(0, 2000), explanation: c.explanation.slice(0, 2000) })),
          expected, stored: now, ...(created ? { created } : {}), ...(unanswered.length ? { unanswered } : {}), ...(read.reason ? { reason: String(read.reason).slice(0, 120) } : {}) } };
      log(`${scenario.id}: veprimi ${result.action} ${unusable ?? problems.join(', ')}${left.length ? ` ${left.length} për stafin` : ''} · biseda ${result.conversation} · $${result.costUsd.toFixed(4)}`);
      const goOn = await onResult(result) !== false && !model.stopped;
      open.delete(scenario.id); show();
      return goOn;
    };
    const queue = [...chosen];
    // The first failure of the test itself ends it; the others are waited for, so nothing writes after the environment is gone.
    const ended = await Promise.allSettled(Array.from({ length: atOnce(snapshot, chosen.length) }, async () => {
      try { while (queue.length) if (!await converse(queue.shift())) queue.length = 0; } catch (error) { queue.length = 0; throw error; }
    }));
    const failure = ended.find(item => item.status === 'rejected');
    if (failure) throw failure.reason;
  } finally { await stack?.stop(); destroy(environment); }
}
