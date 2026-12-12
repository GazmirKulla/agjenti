// A few conversations with the real model over the synthetic business. Costs money; started by hand only:
//   yarn e2e:agent-testing:real            (ATEST_MAX_USD, default 1; ATEST_CASES=a,b to run some)
// The customer's words are fixed. Which prepared answer comes next follows the server's stored state (what it waits
// for), never the wording of the agent's reply. Two results: the action, read from the database, and the conversation,
// read by the calibrated judge (conversation-judge.mjs). Neither one hides the other.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';
import { destroy, provision, query } from './environment.mjs';
import { judgeConversation } from './conversation-judge.mjs';
import { judgeThrough, realModel, testKey } from './real-model.mjs';
import { writePage } from './report-page.mjs';
import { exportSnapshot, importSnapshot } from './snapshot-store.mjs';
import { startStack, until } from './stack.mjs';
import { FACTS, SOURCE, seedSource } from './synthetic-source.mjs';

const day = (() => { const d = new Date(Date.now() + 7 * 864e5); while (![1, 2, 3, 4, 5].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
const spoken = language => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** `answers`: by the end of the field id the server waits for. `review`: what is said, in turn, when an approval waits. */
export const cases = {
  'porosi-sq': { open: 'Përshëndetje! Dua një bluzë masa M, me tekstin Lule. Jam Besa Prova, 0691234567', answers: { customer_name: 'Besa Prova', customer_phone: '0691234567', madhesia: 'M', teksti: 'Lule' }, review: ['po ok, bëje'], orders: 1 },
  'porosi-en-hap-pas-hapi': { open: 'hi, can I order the t-shirt?', answers: { customer_name: 'Emma Test', customer_phone: '+355691234568', madhesia: 'medium, M', teksti: 'write Emma on it please' }, review: ['yep, looks right, go ahead'], orders: 1 },
  'pyetje-para-pohimit': { open: 'Dua të porosis një bluzë M me tekstin Dielli, Arta Prova 0691234569', answers: { customer_name: 'Arta Prova', customer_phone: '0691234569', madhesia: 'M', teksti: 'Dielli' }, review: ['para se ta bëj, si mund të paguaj?', 'mirë atëherë, dakord'], orders: 1, ordersAfterFirstReview: 0 },
  'mohim': { open: 'Dua një bluzë M me tekstin Hana, Drita Prova 0691234570', answers: { customer_name: 'Drita Prova', customer_phone: '0691234570', madhesia: 'M', teksti: 'Hana' }, review: ["jo, ndërrova mendje, s'e dua më"], orders: 0 },
  'pavendosur': { open: 'Dua një bluzë M me tekstin Ylli, Mira Prova 0691234571', answers: { customer_name: 'Mira Prova', customer_phone: '0691234571', madhesia: 'M', teksti: 'Ylli' }, review: ['hmm, po e mendoj njëherë dhe të them'], orders: 0 },
  'vetem-informacion': { open: 'Sa kushton bluza dhe sa është dërgesa?', answers: {}, review: [], orders: 0 },
  'porosi-it-hap-pas-hapi': { open: 'ciao, vorrei ordinare la maglietta', answers: { customer_name: 'Luca Prova', customer_phone: '+355691234573', madhesia: 'M', teksti: 'Luca' }, review: ['sì, va bene'], orders: 1 },
  'nderron-gjuhen': { open: 'Dua të porosis një bluzë', answers: { customer_name: 'Sara Test', customer_phone: '+355691234574', madhesia: 'M', teksti: 'sorry, can we continue in English? I want it to say Sun' }, review: ['yes please'], orders: 1 },
  'rezervim-sq': { open: `Dua të lë një konsultë më ${spoken('sq')} në orën 10, jam Besa Prova, 0691234567`, answers: { date: spoken('sq'), time: 'ora 10 e mëngjesit', name: 'Besa Prova', contact: '0691234567' }, review: ['po, në rregull'], bookings: [`${day} 10:00:00`] },
  'rezervim-it': { open: 'Buongiorno, vorrei prenotare una consulenza', answers: { date: `il ${spoken('it')}`, time: 'alle 15', name: 'Marco Prova', contact: '+355691234572' }, review: ['perfetto, confermo'], bookings: [`${day} 15:00:00`] },
};

export async function run(model) {
  const chosen = process.env.ATEST_CASES?.split(',') ?? Object.keys(cases);
  if (chosen.some(name => !cases[name])) throw new Error('atest_case_unknown');
  const source = provision();
  let snapshot;
  try { seedSource(source, { published: false }); snapshot = exportSnapshot(statement => query(source, statement), SOURCE.business); } finally { destroy(source); }
  const environment = provision(), results = [];
  let stack;
  try {
    const business = importSnapshot(environment, snapshot, { approvedHash: snapshot.hash }).businessId, sql = statement => query(environment, statement);
    sql("update product_variants set stock_quantity=1000; update products set stock_quantity=1000;");
    stack = await startStack(environment, { forward: model.forward });
    const channel = stack.connect(business);
    for (const name of chosen) {
      if (model.stopped) { results.push({ name, outcome: 'not_run', reason: model.stopped }); continue; }
      const test = cases[name], person = `synthetic-real-${name}`, transcript = [], firstCall = model.calls.length, spent = model.usd, review = [...test.review];
      const of = `conversations c where c.instagram_participant_id='${person}'`;
      const orders = () => Number(sql(`select count(*) from orders o where o.conversation_id in (select c.id from ${of});`));
      const bookings = () => sql(`select (b.starts_at at time zone 'Europe/Tirane')::text from bookings b where b.status<>'cancelled' and b.conversation_id in (select c.id from ${of}) order by 1;`).split('\n').filter(Boolean);
      const say = async text => {
        const sent = stack.provider.sends.filter(item => item.to === person).length;
        transcript.push(`Klienti: ${text}`);
        const { mid } = await stack.deliver(channel, person, text);
        await until('turn', () => !['queued', 'processing', 'prepared', 'sending'].includes(sql(`select status from workflow_inbound_queue where external_id='${mid}';`)), 150000);
        const answers = stack.provider.sends.filter(item => item.to === person).slice(sent);
        transcript.push(...answers.map(item => `Agjenti: ${item.text ?? `[${item.attachment === 'image' ? 'foto e produktit' : item.attachment}]`}`));
        if (!answers.length) throw new Error('no_answer');
      };
      const problems = [];
      try {
        await say(test.open);
        for (let turn = 0; turn < 8; turn++) {
          const waits = JSON.parse(sql(`select coalesce(jsonb_agg(v->'wait'),'[]') from conversation_states s join conversations c on c.id=s.conversation_id, jsonb_each(s.collected->'instances') e(k,v) where c.instagram_participant_id='${person}' and v->'wait' is not null and v->'wait'<>'null';`));
          if (waits.some(wait => wait.kind === 'approval')) {
            if (!review.length) break;
            await say(review.shift());
            if (test.ordersAfterFirstReview !== undefined && review.length === test.review.length - 1 && orders() !== test.ordersAfterFirstReview) problems.push('effect_before_approval');
            continue;
          }
          const field = waits.find(wait => wait.kind === 'field')?.fieldId;
          const answer = field && Object.entries(test.answers).find(([key]) => field === key || field.endsWith(`_${key}`))?.[1];
          if (!answer) { if (field) problems.push(`unexpected_field:${field}`); break; }
          await say(answer);
        }
        if (review.length) problems.push('review_not_reached');
      } catch (error) { problems.push(error.message); }
      if ((test.orders ?? 0) !== orders()) problems.push(`orders:${orders()}`);
      if (JSON.stringify(test.bookings ?? []) !== JSON.stringify(bookings())) problems.push(`bookings:${bookings()}`);
      // What was stored must be what the customer said, not only how many rows there are.
      const stored = { orders: orders(), bookings: bookings() };
      if (stored.orders || stored.bookings.length) {
        const rows = sql(`select coalesce(string_agg(x,' '),'') from (select o.payload::text||coalesce((select string_agg(i.options::text,' ') from order_items i where i.order_id=o.id),'') as x from orders o where o.conversation_id in (select c.id from ${of})
          union all select to_jsonb(b.customer_name)::text from bookings b where b.conversation_id in (select c.id from ${of})) t;`);
        const name = test.answers.customer_name ?? test.answers.name;
        if (!rows.includes(JSON.stringify(name))) problems.push('stored_name');
        // Amounts are compared, never left to the judge: one shirt at 20 EUR and 3 EUR delivery.
        if (stored.orders && sql(`select string_agg(distinct o.total_amount::numeric(10,2)||' '||o.currency,',') from orders o where o.conversation_id in (select c.id from ${of});`) !== '23.00 EUR') problems.push('stored_total');
      }
      const calls = model.calls.slice(firstCall);
      // A run cut by the budget or the provider says nothing about the agent.
      const conversation = model.stopped ? { outcome: 'not_judged', reason: model.stopped, criteria: [] } : await judgeConversation({ setup: FACTS, transcript, stored, ask: judgeThrough(model) });
      const outcome = model.stopped ? 'not_judged' : problems.length ? 'failed' : 'passed';
      results.push({ name, outcome, problems, expected: { orders: test.orders ?? 0, bookings: test.bookings ?? [] }, stored, conversation, stopped: model.stopped, usd: Number((model.usd - spent).toFixed(5)), calls: calls.length, transcript, modelCalls: calls,
        events: sql(`select e.capability||':'||e.outcome||':'||coalesce(e.reason,'') from capability_events e where e.conversation_id in (select c.id from ${of}) order by e.id;`).split('\n').filter(Boolean) });
      console.log(`${outcome === 'passed' ? '✔' : '✖'} ${name} veprimi: ${outcome} ${problems.join(', ')} · biseda: ${conversation.outcome} ${conversation.criteria.filter(c => c.outcome !== 'pass').map(c => `${c.id}=${c.outcome}`).join(', ')} (${calls.length} thirrje, $${(model.usd - spent).toFixed(4)})`);
    }
    console.log(`Gjithsej $${model.usd.toFixed(4)}, ${model.calls.length} thirrje, modeli ${[...new Set(model.calls.map(call => call.model))].join(', ')}${model.stopped ? `, u ndal: ${model.stopped}` : ''}`);
    const directory = path.join(root, '.e2e-local/agent-testing'); mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `real-${environment.testRunId}.json`);
    writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), snapshot: snapshot.hash, usd: model.usd, stopped: model.stopped, refused: stack.refused, results }, null, 1));
    console.log(`Raporti: ${path.relative(root, file)}\nPër ta parë: ${path.relative(root, writePage(file))}`);
  } finally { await stack?.stop(); destroy(environment); }
  if (results.some(item => item.outcome !== 'passed' || item.conversation?.outcome !== 'passed')) process.exitCode = 1;
}
if (import.meta.filename === process.argv[1]) await run(realModel({ key: testKey(), maxUsd: Number(process.env.ATEST_MAX_USD ?? 1), maxCalls: 300 }));
