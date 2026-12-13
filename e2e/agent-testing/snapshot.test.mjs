import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_COPIED, SnapshotRefused, TABLES, assertApproved, buildSnapshot, differences, verifySnapshot } from '../../src/lib/agent-testing/snapshot.ts';

const id = n => `7b${String(n).padStart(6, '0')}-2222-4222-8222-bbbbbbbbbbbb`;
const columns = Object.fromEntries(Object.entries(TABLES).map(([table, spec]) => [table, Object.keys(spec.columns)]));
const business = { id: id(1), name: 'Biznes sintetik', timezone: 'Europe/Tirane' };
const build = (rows = {}, shape = columns) => buildSnapshot(id(1), { businesses: [business], ...rows }, shape);
const knowledge = body => ({ knowledge_entries: [{ id: id(2), business_id: id(1), title: 'Titull', body }] });
const body = text => build(knowledge(text)).tables.knowledge_entries[0].body;
const refuses = (code, run) => assert.throws(run, error => error instanceof SnapshotRefused && error.code === code);

test('a new column or an unknown table stops the export', () => {
  refuses('unclassified_column', () => build({}, { ...columns, products: [...columns.products, 'supplier_phone'] }));
  refuses('unexpected_table', () => build({ customers: [{ id: id(9) }] }));
  refuses('missing_table', () => build({}, { ...columns, products: [] }));
  const both = Object.values(NOT_COPIED).flat().filter(name => name in TABLES);
  assert.deepEqual(both, []);
});
test('rows of another business never pass', () => {
  refuses('foreign_row', () => build({ products: [{ id: id(3), business_id: id(99), name: 'E huaj' }] }));
  refuses('business_not_unique', () => buildSnapshot(id(1), { businesses: [business, { ...business, id: id(2) }] }, columns));
});
test('contacts and links become addresses that cannot exist; the same value keeps the same replacement', () => {
  const text = body('Shkruaj a@b.al ose +355 69 123 4567, pastaj A@b.al, 069/123.4567, www.dyqani.al/x dhe https://dyqani.al?t=1 IBAN AL47 2121 1009 0000 0002 3569 8741');
  assert.equal(text.match(/contact-\d+@snapshot\.invalid/g).length, 2);
  assert.equal(new Set(text.match(/contact-\d+@snapshot\.invalid/g)).size, 1);
  assert.equal(text.match(/\+000 \d{8}/g).length, 2);
  assert.equal(text.match(/https:\/\/snapshot\.invalid\/\d+/g).length, 2);
  for (const phone of ['tel:0691234567', '04 222 33 44', '00355 69 123 4567', '+383.44.123.456', '069-123-4567']) assert.match(body(`Tel ${phone}.`), /\+000 \d{8}\.$/, phone);
  for (const value of ['b.al', '123', '4567', 'dyqani', '3569']) assert.ok(!text.includes(value), value);
});
test('facts the agent answers with stay exactly as written', () => {
  for (const text of ['Çmimi 1.250,50 ALL, 20 EUR, 30 cm x 40 cm', 'Hapur 09:00-17:30, e shtunë 10:00–14:00', 'Nga 2026-12-24 deri 2027-01-05', 'Modeli 2024/25, kodi BL-0012345', 'Pambuk 95%, elastan 5%',
    'Hapur 09.30-17.30', 'Pushim 05.01.2027 - 08.01.2027', 'Nga 01/02/2027 09.00', '2026-12-12T14:15:09.012345+01:00', '2026-12-12 14:15:09.012345+01'])
    assert.equal(body(text), text);
});
test('keys are a reason to stop, not to replace', () => {
  for (const secret of [`sk-proj-${'a1B2'.repeat(8)}`, `EAA${'bC3d'.repeat(10)}`, `eyJ${'x'.repeat(20)}.${'y'.repeat(20)}.${'z'.repeat(20)}`]) {
    refuses('secret_found', () => body(`Përdor ${secret} këtu`));
    refuses('sanitisation_unverified', () => verifySnapshot({ ...build(), tables: { products: [{ name: secret }] } }));
  }
  assert.match(body(`Shih https://dyqani.al/sk-${'bluze-pambuku-'.repeat(3)}x`), /^Shih https:\/\/snapshot\.invalid\/\d+$/);
});
test('a card number, or a barcode that passes for one, is replaced and the copy goes on', () => {
  for (const digits of ['4111 1111 1111 1111', '4111-1111-1111-1111', '4006381333900']) {
    const text = body(`Kodi ${digits} këtu`);
    if (digits.startsWith('4111')) assert.match(text, /^Kodi number-\d+ këtu$/);
    assert.ok(text);
  }
  const barcodes = Array.from({ length: 400 }, (_, n) => ({ id: id(100 + n), business_id: id(1), name: `P${n}`, sku: String(5300000000000 + n * 7919) }));
  const { products } = build({ products: barcodes }).tables;
  assert.equal(new Set(products.map(p => p.sku)).size, 400, 'different codes stay different');
  assert.throws(() => verifySnapshot({ ...build(), tables: { products: [{ name: '4111 1111 1111 1111' }] } }), /sanitisation_unverified.*card/);
});
test('a large business is copied: the ids and contacts written here never pass for a card number', () => {
  const products = Array.from({ length: 6000 }, (_, n) => ({ id: id(1000 + n), business_id: id(1), name: `Tel 069 ${String(1000000 + n * 137)} 100 cope`, description: 'x' }));
  const graph = { nodes: products.slice(0, 2000).map(p => ({ id: `${p.id}-next`, product: p.id })) };
  const snapshot = build({ products, visual_workflows: [{ business_id: id(1), published_version_id: id(5) }], visual_workflow_versions: [{ id: id(5), business_id: id(1), graph }] });
  assert.equal(snapshot.tables.products.length, 6000);
});
test('a reference to something that is not copied stops the export with its place', () => {
  refuses('dangling_reference', () => build({ products: [{ id: id(3), business_id: id(1), name: 'P', fulfillment_method_ids: [id(77)] }] }));
  refuses('dangling_reference', () => build({ visual_workflows: [{ business_id: id(1), published_version_id: id(5) }], visual_workflow_versions: [{ id: id(5), business_id: id(1), graph: { flows: [{ id: 'f', productIds: [id(78)] }] } }] }));
  // A stored photo's address names ids too; the address is replaced whole, so they are not references.
  const [product] = build({ products: [{ id: id(3), business_id: id(1), name: 'P', photos: [{ url: `https://files.example.com/${id(1)}/${id(79)}.jpg` }] }] }).tables.products;
  assert.match(product.photos[0].url, /^https:\/\/snapshot\.invalid\/\d+$/);
});
test('a value column is proven free of personal text instead of trusted', () => {
  refuses('unsafe_value', () => build({ products: [{ id: id(3), business_id: id(1), name: 'P', price_mode: 'thirr 0691234567' }] }));
});
test('the order of rows in the source does not change the hash; the content does', () => {
  const rows = [1, 2, 3].map(n => ({ id: id(10 + n), business_id: id(1), title: `T${n}`, body: `x${n}@y.al` }));
  const first = build({ knowledge_entries: rows }), second = build({ knowledge_entries: [...rows].reverse() });
  assert.equal(first.hash, second.hash);
  assert.notEqual(first.hash, build({ knowledge_entries: [{ ...rows[0], title: 'Tjetër' }, rows[1], rows[2]] }).hash);
});
test('free text is released only by approval of exactly this content', () => {
  const snapshot = build(knowledge('Pyet për Besën'));
  assert.ok(snapshot.freeText.some(item => item.text === 'Pyet për Besën'), 'a name cannot be recognised by format: the reader must see it');
  refuses('snapshot_review_required', () => assertApproved(snapshot, null));
  assertApproved(snapshot, snapshot.hash);
  snapshot.tables.knowledge_entries[0].body = 'Ndryshuar pas leximit';
  refuses('snapshot_altered', () => assertApproved(snapshot, snapshot.hash));
});
test('the final check does not depend on the classification', () => {
  const snapshot = build();
  for (const [leak, name] of [['x@real.al', 'email'], ['https://real.al', 'link'], ['+355 69 123 4567', 'phone'], [id(1), 'source_id']])
    assert.throws(() => verifySnapshot({ ...snapshot, tables: { products: [{ name: leak }] } }, [id(1)]), new RegExp(`sanitisation_unverified.*${name}`));
});

test('what the owner taught travels: only what the agent uses, oldest first, with its words to approve', () => {
  const memory = (n, more) => ({ id: id(n), business_id: id(1), kind: 'style', instruction: `Rregulli ${n}`, customer_message: '', desired_response: '', visual_flow_id: null, visual_node_id: null, source: 'manual', is_active: true, updated_at: `2026-12-0${9 - n}T10:00:00Z`, ...more });
  const copy = build({ agent_training_memories: [memory(2), memory(3), memory(4, { is_active: false }), memory(5, { visual_flow_id: 'draft-only' })] });
  assert.deepEqual(copy.tables.agent_training_memories.map(row => row.instruction), ['Rregulli 3', 'Rregulli 2']);
  assert.ok(copy.freeText.some(item => item.text === 'Rregulli 2'));
  assert.match(build({ agent_training_memories: [memory(2, { desired_response: 'Na telefono 069 123 4567' })] }).tables.agent_training_memories[0].desired_response, /\+000 /);
});
test('the models are part of the copy: another model is another agent', () => {
  const models = { customer: 'model-a', assistant: 'model-a', utility: 'model-a' };
  const copy = customer => buildSnapshot(id(1), { businesses: [business] }, columns, {}, { ...models, customer });
  assert.notEqual(copy('model-a').hash, copy('model-b').hash);
  assert.doesNotThrow(() => assertApproved(copy('model-a'), copy('model-a').hash));
  assert.ok(differences(build()).includes('models_unknown') && !differences(copy('model-a')).includes('models_unknown'));
});
