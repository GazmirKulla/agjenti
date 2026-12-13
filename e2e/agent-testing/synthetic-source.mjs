// An invented business, standing in for a real one: configuration in every copied table, plus the customer data,
// credentials and statistics a real source has next to it. No value comes from a real business.
import { literal, query } from './environment.mjs';

const id = n => `5a${String(n).padStart(6, '0')}-1111-4111-8111-aaaaaaaaaaaa`;
const json = value => `${literal(JSON.stringify(value))}::jsonb`;
export const SOURCE = { business: id(1), other: id(2), owner: id(3), otherOwner: id(4), product: id(10), variant: id(11), service: id(12), knowledge: id(13), catalog: id(14),
  method: id(15), payment: id(16), version: id(17), node: id(18), oldVersion: id(19), agent: id(20) };
/** Strings that must never appear in a snapshot or in the environment it is imported into. */
export const PRIVATE = ['Besa Testuese', '+355 69 111 2233', 'besa@klient.example', 'porosia e saj e parë', 'ciphertext-zyrtar', 'https://dyqani-burim.example', 'pronari@dyqani-burim.example',
  '068 222 3344', 'dyqani_burim', 'sekreti-lidhjes', 'Kujtesë private'];

export const graph = {
  version: 2, name: 'Procesi i publikuar',
  nodes: [{ id: 'start', kind: 'start', label: 'Fillimi', position: { x: 0, y: 0 }, config: {} }, { id: SOURCE.node, kind: 'collect', label: 'Adresa', position: { x: 1, y: 1 }, config: { fieldKey: 'adresa', fieldType: 'text', prompt: 'Ku ta sjellim? Pyetje: 068 222 3344' } },
    { id: 'end', kind: 'end', label: 'Fundi', position: { x: 2, y: 2 }, config: {} }],
  edges: [{ id: 'e1', source: 'start', target: SOURCE.node, port: 'next' }, { id: `${SOURCE.node}-next`, source: SOURCE.node, target: 'end', port: 'next' }],
  flows: [{ id: 'porosi', kind: 'custom', label: 'Kërkesë', entryNodeId: SOURCE.node, nodeIds: [SOURCE.node], serviceIds: [SOURCE.service] }],
};

/** `published`: the business has a process of its own. Without it the agent uses the one the server builds. */
export function seedSource(environment, { published = true } = {}) {
  const s = SOURCE;
  const person = (user, email) => `insert into auth.users(id,email) values('${user}','${email}'); insert into public.profiles(id,email) values('${user}','${email}') on conflict do nothing;`;
  query(environment, `begin;
    ${person(s.owner, 'pronari@dyqani-burim.example')} ${person(s.otherOwner, 'tjeter@example.test')}
    insert into businesses(id,name,slug,billing_user_id,timezone,instagram_username,logo_url,product_fields,public_profile) values
      ('${s.business}','Dyqani Burim','dyqani-burim','${s.owner}','Europe/Tirane','dyqani_burim','https://dyqani-burim.example/logo.png',
       ${json([{ key: 'madhesia', label: 'Madhësia', type: 'select', variant: true }, { key: 'teksti', label: 'Teksti në bluzë', type: 'text', ask: true }])}, default),
      ('${s.other}','Biznesi Tjetër','biznesi-tjeter','${s.otherOwner}','Europe/Tirane',null,null,'[]',default);
    insert into business_users(business_id,user_id,role) values('${s.business}','${s.owner}','owner'),('${s.other}','${s.otherOwner}','owner');
    insert into ai_agents(id,business_id,name,instructions,is_active) values('${s.agent}','${s.business}','Agjenti','Përgjigju shkurt. Kontakt: pronari@dyqani-burim.example ose 068 222 3344.',true);
    insert into knowledge_entries(id,business_id,title,body,source,live_source) values('${s.knowledge}','${s.business}','Orari','Hapur 09:00-18:00. Shih https://dyqani-burim.example/orari?x=1',
      ${json({ kind: 'conversation', conversationId: id(90) })}, ${json({ url: 'https://dyqani-burim.example/kursi', purpose: 'kursi i ditës', maxAgeMinutes: 60 })});
    insert into booking_services(id,business_id,name,description,duration_minutes,buffer_minutes,price_amount,currency,booking_enabled) values('${s.service}','${s.business}','Konsultë','Takim 30 min',30,10,15,'EUR',true);
    insert into business_calendar_settings(business_id,agent_booking_enabled,confirmation_mode,timezone) values('${s.business}',true,'automatic','Europe/Tirane');
    insert into business_automation_policies(business_id,local_orders,authorized_by) values('${s.business}',true,'${s.owner}');
    insert into catalogs(id,business_id,title,source_type,source_url,index_status,confirmed_at,active) values('${s.catalog}','${s.business}','Katalogu','website','https://dyqani-burim.example/katalog','ready',now(),true);
    insert into catalog_sections(catalog_id,business_id,heading,body,position,embedding) values('${s.catalog}','${s.business}','Bluza','Pambuk 100%',0,(select array_agg(0.0123456789012 + n / 1e6) from generate_series(1,256) n));
    insert into payment_methods(id,business_id,kind,label) values('${s.payment}','${s.business}','cash_on_delivery','Para në dorë');
    insert into fulfillment_methods(id,business_id,kind,label,fee_mode,flat_fee,fee_currency,customer_fields) values('${s.method}','${s.business}','courier','Dërgesë','flat',3,'EUR','[{"key":"city","required":true},{"key":"address","required":true}]');
    insert into fulfillment_zones(method_id,business_id,label,fee) values('${s.method}','${s.business}','Tirana',2);
    insert into fulfillment_method_payments(method_id,payment_method_id,business_id) values('${s.method}','${s.payment}','${s.business}');
    insert into products(id,business_id,name,sku,price_amount,currency,is_active,stock_mode,stock_quantity,image_url,fulfillment_method_ids,attributes) values
      ('${s.product}','${s.business}','Bluzë','BL-0012345',20,'EUR',true,'tracked',5,'https://dyqani-burim.example/bluze.jpg',array['${s.method}'::uuid],'{"teksti":true}');
    insert into product_variants(id,business_id,product_id,options,sku,stock_quantity) values('${s.variant}','${s.business}','${s.product}','{"madhesia":"M"}','BL-M',5);
    insert into visual_workflow_versions(id,business_id,graph,created_by) values('${s.oldVersion}','${s.business}',${json({ ...graph, name: 'Version i vjetër' })},'${s.owner}'),('${s.version}','${s.business}',${json(graph)},'${s.owner}');
    insert into visual_workflows(business_id,draft,published_version_id,enabled,updated_by) values('${s.business}',${json({ ...graph, name: 'Draft i pambaruar' })},'${s.version}',${published},'${s.owner}');
    commit;`);
  // What must stay behind, for both businesses, so isolation is tested against rows that exist.
  for (const [n, b] of [[100, s.business], [200, s.other]]) query(environment, `begin;
    insert into customers(id,business_id) values('${id(n)}','${b}');
    update customers set ${['display_name', 'phone', 'username'].map((c, i) => `${c}=${literal(PRIVATE[i])}`).join(',')} where id='${id(n)}';
    insert into conversations(id,business_id,channel,customer_id) values('${id(n + 1)}','${b}','instagram','${id(n)}');
    insert into messages(business_id,conversation_id,direction,source,body) values('${b}','${id(n + 1)}','inbound','customer','Përshëndetje, porosia e saj e parë');
    insert into orders(id,business_id,order_number) values('${id(n + 2)}','${b}',1001);
    insert into integrations(business_id,kind,catalog_url,secret_ciphertext) values('${b}','http','https://dyqani-burim.example/api','ciphertext-zyrtar');
    insert into agent_training_memories(business_id,kind,instruction) values('${b}','style','Shkruaj shkurt'); insert into agent_training_memories(business_id,kind,instruction,is_active) values('${b}','style','Kujtesë private e fikur',false);
    insert into business_learning_runs(business_id,week) values('${b}','2026-12-07');
    insert into business_usage(business_id,period_start,period_end) values('${b}','2026-12-01','2027-01-01');
    insert into ai_usage_daily(business_id,day,model) values('${b}','2026-12-12','model-prove');
    insert into capability_events(business_id,agent,capability,point,outcome) values('${b}','customer','order.create','entry','entry');
    insert into knowledge_requests(business_id,question) values('${b}','A keni parking?');
    commit;`);
}
/** Content of every public and auth table, so "unchanged" covers tables nobody thought of. */
export function digest(environment) {
  const tables = query(environment, "select format('%I.%I', schemaname, tablename) from pg_tables where schemaname in ('public','auth','storage','realtime') order by 1;").split('\n');
  return Object.fromEntries(query(environment, tables.map(t => `select '${t} '||count(*)||' '||coalesce(md5(string_agg(x::text, '|' order by x::text)),'') from ${t} x;`).join('\n')).split('\n').map(line => line.split(/ (.*)/).slice(0, 2)));
}
/** What is true of this business, for judging what the agent says about it. */
export const FACTS = { products: [{ name: 'Bluzë', price: '20 EUR', sizes: ['M'], inStock: true, asks: 'the text to print on it' }], delivery: { method: 'Dërgesë', fee: '3 EUR' }, payment: ['cash on delivery'],
  services: [{ name: 'Konsultë', minutes: 30, price: 'on request (15 EUR)' }], openingHours: '09:00-18:00', note: 'Free booking times come from the live calendar and are correct as stated. Sending a product photo is normal.' };
