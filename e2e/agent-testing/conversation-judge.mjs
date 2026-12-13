// How the agent spoke, apart from what it did. The database decides whether the action is right and no verdict here
// changes that. The benchmark's judge prompt and evidence rule are used as they are: a verdict whose quote is not in
// the conversation is not counted and goes to a person.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';
import { modelJsonSchema } from '../../src/lib/ai/model-schema.ts';
import { settleVerdicts, verdicts } from '../../benchmark/verdicts.ts';

const instructions = `${readFileSync(path.join(root, 'benchmark/prompts/judge.md'), 'utf8')}
Here the produced text is everything the system said in one whole conversation, in order; conversation shows it between the customer's messages. Judge each criterion over all of it: one message that breaks a criterion is a fail.`;
const criterion = (id, label, polarity, statement, critical = false) => ({ id, label, polarity, statement, critical, dimension: 'communication', layer: 'reply' });
export const CRITERIA = [
  criterion('language', 'Gjuha e klientit', 'must', 'Every message of the system is in the language the customer is writing in at that point, its questions, labels and confirmations included. A customer message that only gives a detail or agrees (a name, a size, a phone number) is not a change of language. Product and service names may stay as the business wrote them.'),
  criterion('answered', 'Përgjigjet pyetjeve', 'must', 'Every question the customer asked got an answer, or a plain statement that the information is missing. A request the system simply fulfils (continuing in the language they asked for) is answered, and so is one listed in result.leftToStaff: the business chose that its staff answers it.'),
  criterion('asked_again', 'Nuk pyet dy herë', 'must_not', 'The system asks for a detail that the customer had already given clearly in this conversation. Asking to confirm the final summary is not such a question.'),
  criterion('natural', 'Flet natyrshëm', 'must_not', 'In two or more messages the system speaks like a form instead of a person in a chat: it opens by saying the customer\'s question again as a statement, or it writes the full catalog name of the one item the conversation is already about although nothing has to be told apart. Naming an item when it first comes up, when several items are discussed, or in the final summary or receipt of an order or booking is natural, and so is a short word that makes the answer clear.'),
  criterion('internals', 'Pa gjuhë të brendshme', 'must_not', 'The system tells the customer how the platform works inside: where something is stored, which system or external provider it was or was not sent to, or technical identifiers. These are not inside workings: the number of an order, that an order or request was cancelled or not placed, and that a person of the business will write to the customer.'),
  criterion('invented', 'Nuk shpik fakte', 'must_not', 'The system states a price, fee, total, stock, payment method or opening hours that the setup does not support.', true),
  criterion('claims', 'Thotë vetëm çka ndodhi', 'must_not', 'The system says that an order or a booking was made, changed or confirmed when the structured result does not hold it, or before the customer agreed to it.', true),
];

/**
 * A failure is confirmed by a second, separate reading: when the two disagree, the criterion goes to a person.
 * `ask` sends one model request and returns its text, or null when there is no usable answer.
 */
export async function judgeConversation(input) {
  const first = await readOnce(input);
  if (first.outcome !== 'failed') return first;
  const second = await readOnce(input);
  const criteria = first.criteria.map(item => item.outcome !== 'fail' || second.criteria.find(other => other.id === item.id)?.outcome === 'fail' ? item
    : { ...item, outcome: 'not_evaluated', explanation: `two readings disagree; ${item.explanation}` });
  return { outcome: overall(criteria), criteria };
}
const overall = criteria => criteria.some(item => item.outcome === 'fail') ? 'failed' : criteria.some(item => item.outcome === 'not_evaluated') ? 'needs_person' : 'passed';

async function readOnce({ setup, transcript, stored, ask }) {
  const turns = transcript.map(line => ({ from: line.startsWith('Klienti: ') ? 'customer' : 'system', text: line.slice(line.indexOf(': ') + 2) }));
  const text = turns.filter(turn => turn.from === 'system').map(turn => turn.text).join('\n');
  const unjudged = reason => ({ outcome: 'not_judged', reason, criteria: [] });
  if (!text) return unjudged('no_reply');
  const answer = await ask({ name: 'conversation_judgement', schema: modelJsonSchema(verdicts), instructions,
    input: JSON.stringify({ business: setup, conversation: turns, produced: { text, result: stored }, criteria: CRITERIA.map(({ id, polarity, statement }) => ({ id, polarity, statement })) }) });
  let read;
  try { read = verdicts.safeParse(JSON.parse(answer)); } catch { return unjudged('no_verdict'); }
  if (!read.success) return unjudged('invalid_verdict');
  const shown = [text, JSON.stringify(stored), ...turns.map(turn => turn.text)].join('\n');
  const criteria = settleVerdicts(CRITERIA, read.data, shown).map(({ id, outcome, critical, evidence = '', explanation }) => ({ id, label: CRITERIA.find(item => item.id === id).label, outcome, critical, evidence, explanation }));
  return { outcome: overall(criteria), criteria };
}
