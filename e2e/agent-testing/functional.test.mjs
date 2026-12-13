// A synthetic customer, the real webhook, queue, engine, RPCs and database. The model is scripted and Meta and Google
// Calendar are simulated: this proves what the server does with a reading, not that a real model reads well.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { destroy, destroyRun, leftovers, provision, query, usersOf } from './environment.mjs';
import { exportSnapshot, importSnapshot } from './snapshot-store.mjs';
import { SOURCE, seedSource } from './synthetic-source.mjs';
import { startStack, until } from './stack.mjs';
import { scriptedModel, steps } from './scripted-model.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let run, stack, business, channel, beforeModel = null;
const sql = statement => query(run, statement);
const count = (table, where = 'true') => Number(sql(`select count(*) from ${table} where ${where};`));
const row = statement => JSON.parse(sql(`select to_jsonb(x) from (${statement}) x;`) || 'null');

// A working day within the 90 days the calendar accepts, whatever day the test runs on.
const day = (() => { const d = new Date(Date.now() + 7 * 864e5); while (![1, 2, 3, 4, 5].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
const script = {};
const model = scriptedModel(script);

before(async () => {
  const source = provision();
  let snapshot;
  try { seedSource(source, { published: false }); snapshot = exportSnapshot(statement => query(source, statement), SOURCE.business); }
  finally { destroy(source); }
  run = provision();
  business = importSnapshot(run, snapshot, { approvedHash: snapshot.hash }).businessId;
  stack = await startStack(run, { model: async (...request) => { await beforeModel?.(...request); return model(...request); } });
  channel = stack.connect(business);
  const product = sql('select id from products;'), service = sql('select id from booking_services;');
  Object.assign(script, {
    'Dua një bluzë': steps.start('auto_order', { productId: [product, 'bluzë'] }),
    'Besa Prova, +355691234567, masa M, teksti Lule, Tiranë, Rruga Provë 1': steps.tell({ customer_name: ['Besa Prova', 'Besa Prova'], customer_phone: ['+355691234567', '+355691234567'], madhesia: ['M', 'masa M'], teksti: ['Lule', 'teksti Lule'], customer_city: ['Tiranë', 'Tiranë'], customer_address: ['Rruga Provë 1', 'Rruga Provë 1'] }),
    'Po, e konfirmoj': steps.approve(),
    'Po (për diçka që nuk ekziston)': steps.approve({ waitId: 'w999' }),
    'Dua një konsultë': steps.start('auto_booking', { serviceId: [service, 'konsultë'] }),
    'Faleminderit': steps.nothing(),
  });
  for (const time of ['10:00', '12:00', '14:00']) script[`Arta Prova, arta, ${day} ora ${time}`] = steps.tell({ date: [day, day], time: [time, time], name: ['Arta Prova', 'Arta Prova'], contact: ['arta', 'arta'] });
});
after(async () => { await stack?.stop(); if (run) destroy(run); });

/** Says one thing and waits for the answer, as a person does. */
async function say(person, text, options) {
  const sent = stack.provider.sends.filter(send => send.to === person).length;
  const { status, mid } = await stack.deliver(channel, person, text, options);
  assert.equal(status, 200);
  const answer = await until(`answer to "${text}"`, () => stack.provider.sends.filter(send => send.to === person)[sent]);
  await until('stored receipt', () => count('workflow_inbound_queue', `external_id='${mid}' and status in ('queued','processing','prepared','sending')`) === 0);
  return { answer: answer.text, mid };
}
/** What the server recorded about this person's messages: a refusal must be for its own reason, not for any reason. */
const recorded = person => sql(`select string_agg(distinct e.capability||':'||e.outcome||':'||coalesce(e.reason,''),' ') from capability_events e join conversations c on c.id=e.conversation_id where c.instagram_participant_id='${person}';`);
const orders = person => count('orders o join conversations c on c.id=o.conversation_id', `c.instagram_participant_id='${person}'`);
const bookings = person => count('bookings b join conversations c on c.id=b.conversation_id', `c.instagram_participant_id='${person}'`);
async function upToApproval(person) { await say(person, 'Dua një bluzë'); return say(person, 'Besa Prova, +355691234567, masa M, teksti Lule, Tiranë, Rruga Provë 1'); }

test('an order: from the message to the stored row, with the terms the customer saw', async () => {
  const person = 'synthetic-person-order', stock = Number(sql('select stock_quantity from product_variants;'));
  const review = await upToApproval(person);
  assert.match(review.answer, /23 EUR/, 'price 20 and delivery 3, computed by the server');
  assert.equal(orders(person), 0, 'nothing is ordered before the approval');
  await say(person, 'Po, e konfirmoj');
  const order = row(`select o.*, c.business_id as conversation_business, i.quantity, i.unit_amount, i.product_id, i.options from orders o join conversations c on c.id=o.conversation_id join order_items i on i.order_id=o.id where c.instagram_participant_id='${person}'`);
  assert.equal(order.business_id, business);
  assert.equal(order.conversation_business, business);
  assert.equal(Number(order.total_amount), 23);
  assert.equal(order.currency, 'EUR');
  assert.equal(Number(order.quantity), 1);
  assert.equal(order.status, 'confirmed');
  assert.ok(JSON.stringify(order).includes('Lule'), "the customer's own text travels with the order");
  assert.equal(Number(sql('select stock_quantity from product_variants;')), stock - 1);
  assert.equal(count('capability_events', "capability='customer.order' and outcome='success' and mode='live'") >= 1, true);
  assert.deepEqual(stack.provider.errors, []);
});

test('the same message delivered again, or the same approval repeated, orders nothing more', async () => {
  const person = 'synthetic-person-repeat';
  await upToApproval(person);
  const { mid } = await say(person, 'Po, e konfirmoj');
  assert.equal(orders(person), 1);
  const sends = stack.provider.sends.length, stock = sql('select stock_quantity from product_variants;');
  const repeated = await Promise.all([1, 2, 3].map(() => stack.deliver(channel, person, 'Po, e konfirmoj', { mid })));
  assert.deepEqual(repeated.map(item => item.status), [200, 200, 200]);
  await stack.work();
  assert.equal(count('workflow_inbound_queue', `external_id='${mid}'`), 1);
  assert.equal(orders(person), 1);
  assert.equal(stack.provider.sends.length, sends, 'no second answer either');
  assert.equal(sql('select stock_quantity from product_variants;'), stock);
});

test('an approval of something that was not asked is refused', async () => {
  const person = 'synthetic-person-invalid';
  await upToApproval(person);
  await say(person, 'Po (për diçka që nuk ekziston)');
  assert.equal(orders(person), 0);
  assert.match(recorded(person), /customer\.understanding:failure:invalid_approval_target/);
  // The pending review is still the customer's to approve.
  await say(person, 'Po, e konfirmoj');
  assert.equal(orders(person), 1);
});

test('an approval after the review expired orders nothing and shows the review again', async () => {
  const person = 'synthetic-person-expired';
  await upToApproval(person);
  // Time passes in the stored state only; the clocks of leases and timeouts are untouched.
  sql(`update conversation_states s set collected=(select jsonb_set(s.collected,'{instances}',jsonb_object_agg(k, case when v ? 'wait' and v->'wait'<>'null' then jsonb_set(v,'{wait,expiresAt}','1') else v end)) from jsonb_each(s.collected->'instances') e(k,v))
    from conversations c where c.id=s.conversation_id and c.instagram_participant_id='${person}';`);
  const { answer } = await say(person, 'Po, e konfirmoj');
  assert.equal(orders(person), 0);
  assert.match(answer, /23 EUR/, 'the customer sees the review again');
  await say(person, 'Po, e konfirmoj');
  assert.equal(orders(person), 1, 'and approves the new one');
});

test('an unsigned or wrongly signed message never enters the queue', async () => {
  const jobs = count('workflow_inbound_queue');
  assert.equal((await stack.deliver(channel, 'synthetic-person-forged', 'Dua një bluzë', { signature: 'sha256=00' })).status, 401);
  assert.equal(count('workflow_inbound_queue'), jobs);
});

test('a booking: stored, and one event in the simulated calendar', async () => {
  stack.connectCalendar(business);
  const person = 'synthetic-person-booking';
  await say(person, 'Dua një konsultë');
  await say(person, `Arta Prova, arta, ${day} ora 10:00`);
  assert.equal(bookings(person), 0);
  await say(person, 'Po, e konfirmoj');
  const booking = row(`select b.*, (b.starts_at at time zone 'Europe/Tirane')::text as local, extract(epoch from b.blocked_until-b.starts_at)/60 as held from bookings b join conversations c on c.id=b.conversation_id where c.instagram_participant_id='${person}'`);
  assert.equal(booking.local, `${day} 10:00:00`);
  assert.equal(Number(booking.held), 40, '30 minutes and a 10 minute buffer');
  assert.equal(booking.status, 'confirmed');
  assert.equal(booking.sync_status, 'synced');
  assert.deepEqual([...stack.provider.calendar.keys()], [booking.google_event_id]);
});

test('two customers approve the same time at the same moment: the database keeps one', async () => {
  const people = ['synthetic-person-race-a', 'synthetic-person-race-b'];
  for (const person of people) { await say(person, 'Dua një konsultë'); await say(person, `Arta Prova, arta, ${day} ora 12:00`); }
  await Promise.all(people.map(person => say(person, 'Po, e konfirmoj')));
  assert.equal(people.reduce((sum, person) => sum + bookings(person), 0), 1);
  assert.equal(count('bookings', `(starts_at at time zone 'Europe/Tirane')='${day} 12:00' and status<>'cancelled'`), 1);
  assert.match(people.map(recorded).join(' '), /customer\.booking:failure:slot_unavailable/, 'the other one was refused for this reason');
  // Below the application too: a direct write of an overlapping time is refused by the constraint itself.
  assert.throws(() => sql(`insert into bookings(business_id,service_id,service_name,customer_name,starts_at,ends_at,blocked_until,status) select business_id,service_id,service_name,'Tjetër Prova',starts_at+interval '5 minutes',ends_at+interval '5 minutes',blocked_until+interval '5 minutes','confirmed' from bookings limit 1;`), /bookings_no_overlap/);
});

test('a time that became busy in the calendar after the review is not booked', async () => {
  const person = 'synthetic-person-busy';
  await say(person, 'Dua një konsultë');
  await say(person, `Arta Prova, arta, ${day} ora 14:00`);
  const at = time => new Date(sql(`select to_json('${day} ${time}'::timestamp at time zone 'Europe/Tirane')#>>'{}';`)).toISOString();
  stack.provider.calendar.set('outside-event', { id: 'outside-event', start: { dateTime: at('14:00') }, end: { dateTime: at('15:00') } });
  await say(person, 'Po, e konfirmoj');
  assert.equal(bookings(person), 0);
  assert.match(recorded(person), /customer\.booking:failure:slot_unavailable/);
  stack.provider.calendar.delete('outside-event');
});

test('an answer whose delivery is unknown is never sent again', async () => {
  const person = 'synthetic-person-uncertain';
  stack.provider.fault = 'uncertain';
  const { mid } = await say(person, 'Faleminderit');
  await stack.work(); await stack.work();
  assert.equal(stack.provider.sends.filter(send => send.to === person).length, 1);
  assert.notEqual(sql(`select status from workflow_inbound_queue where external_id='${mid}';`), 'sent', 'an unknown result is not reported as sent');
});

test('the worker dies after the order is stored and before the answer: one order, one answer after the restart', async () => {
  const person = 'synthetic-person-crash';
  await upToApproval(person);
  const sends = () => stack.provider.sends.filter(send => send.to === person).length, answered = sends();
  let reached;
  const stored = new Promise(resolve => { reached = resolve; });
  // Held while writing the reply: the effect is already committed, the turn is not.
  beforeModel = schema => schema === 'process_reply' ? (reached(), new Promise(() => {})) : undefined;
  const { mid } = await stack.deliver(channel, person, 'Po, e konfirmoj');
  await stored;
  assert.equal(orders(person), 1);
  await stack.crash();
  beforeModel = null;
  assert.equal(sends(), answered);
  assert.equal(sql(`select status from workflow_inbound_queue where external_id='${mid}';`), 'processing');
  await stack.restart();
  await stack.work();
  assert.equal(sends(), answered, 'the dead worker still holds the lease');
  sql(`update workflow_inbound_queue set leased_until=now()-interval '1 second' where external_id='${mid}';`); // The lease runs out.
  await stack.work();
  await until('answer after the restart', () => sends() > answered);
  await until('stored receipt', () => sql(`select status from workflow_inbound_queue where external_id='${mid}';`) === 'sent');
  assert.equal(orders(person), 1);
  assert.equal(sends(), answered + 1);
});

test('nothing but the simulators was contacted', () => {
  assert.deepEqual(stack.refused, []);
});

test('cleanup ends the writers and leaves nothing, and can be repeated', async () => {
  const { directory, testRunId } = run;
  await stack.deliver(channel, 'synthetic-person-last', 'Dua një bluzë'); // Work is in progress when the cleanup starts.
  assert.deepEqual(destroyRun(testRunId), { removed: true });
  assert.deepEqual(destroyRun(testRunId), { removed: false });
  assert.ok(!existsSync(directory));
  assert.deepEqual(usersOf(directory), []);
  await assert.rejects(fetch('http://127.0.0.1:3103/'), 'the application no longer answers');
  await stack.stop();
  stack = run = null;
});

test('cleanup after the runner itself crashed: its processes, database and files are gone', async () => {
  const child = spawn(process.execPath, ['--no-warnings', path.join(path.dirname(fileURLToPath(import.meta.url)), 'crash-fixture.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] });
  const { testRunId, directory } = JSON.parse(await new Promise((resolve, reject) => { child.stdout.once('data', data => resolve(String(data))); child.once('exit', () => reject(new Error('fixture ended early'))); }));
  child.kill('SIGKILL');
  await wait(500);
  assert.ok(usersOf(directory).length >= 2, 'the database, PostgREST and the application survived their runner');
  assert.ok(leftovers().some(item => item.testRunId === testRunId));
  assert.deepEqual(destroyRun(testRunId), { removed: true });
  assert.deepEqual(usersOf(directory), []);
  assert.ok(!leftovers().some(item => item.testRunId === testRunId));
});
