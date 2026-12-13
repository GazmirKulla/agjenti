// What the agent left in the test's own database for one customer, read before the environment is destroyed: a person
// looks at it afterwards as the business's test mode. Bounded as the panel accepts it (detailContract in store.ts).
const cut = (value, length) => value === null || value === undefined || value === '' ? null : String(value).slice(0, length);

/** `of` is a subquery of the customer's conversations; `sql` returns what psql prints. */
export function createdRecords(sql, of) {
  const read = JSON.parse(sql(`select json_build_object(
    'timezone',(select timezone from businesses b join conversations c on c.business_id=b.id where c.id in ${of} limit 1),
    'orders',(select coalesce(json_agg(r order by r.created_at),'[]') from (select o.order_number,o.status,o.created_at,o.currency,o.total_amount,o.items_amount,o.fulfillment_fee,
        o.fulfillment,o.delivery,o.payment,o.payload->'customer' as customer,o.payload->>'note' as note,
        (select coalesce(json_agg(json_build_object('name',coalesce(p.name,i.options->>'website_product'),'variant',v.options,'quantity',i.quantity,'amount',i.unit_amount,'options',i.options) order by i.position nulls first),'[]')
          from order_items i left join products p on p.id=i.product_id left join product_variants v on v.id=i.variant_id where i.order_id=o.id) as items
      from orders o where o.conversation_id in ${of} order by o.created_at limit 10) r),
    'bookings',(select coalesce(json_agg(r order by r.starts_at),'[]') from (select service_name,customer_name,customer_contact,notes,starts_at,ends_at,status from bookings where conversation_id in ${of} order by starts_at limit 10) r),
    'questions',(select coalesce(json_agg(r order by r.created_at),'[]') from (select q.question,k.status,k.created_at from knowledge_request_conversations k join knowledge_requests q on q.id=k.request_id where k.conversation_id in ${of} order by k.created_at limit 20) r),
    'actions',(select coalesce(json_agg(r order by r.id),'[]') from (select id,capability,point,outcome,reason,created_at from capability_events where agent='customer' and conversation_id in ${of} order by id limit 120) r));`));
  // Simple values only: the choices and the customer's own texts. Anything nested is the engine's, not for reading.
  const words = value => value && typeof value === 'object' ? Object.entries(value).filter(([, v]) => ['string', 'number'].includes(typeof v) && v !== '').slice(0, 20).map(([key, v]) => ({ label: key.slice(0, 80), value: String(v).slice(0, 500) })) : [];
  // A choice is stored under the engine's keys too (variant_…, ask_…): each is shown once, by the product's own name.
  const choices = (...groups) => [...new Map(groups.flatMap(words).map(({ label, value }) => [label.replace(/^(variant|ask)_/, ''), value])).entries()].filter(([label]) => label !== 'website_product').map(([label, value]) => ({ label, value }));
  const amount = value => value === null || value === undefined ? null : Number(value);
  return {
    timezone: cut(read.timezone, 60) ?? 'Europe/Tirane',
    orders: read.orders.map(o => ({ number: o.order_number, status: o.status, at: o.created_at, currency: o.currency, total: amount(o.total_amount), itemsTotal: amount(o.items_amount), fee: amount(o.fulfillment_fee),
      items: o.items.slice(0, 20).map(i => ({ name: cut(i.name, 200), quantity: Number(i.quantity), amount: amount(i.amount), choices: choices(i.variant, i.options) })),
      customer: { name: cut(o.customer?.name, 200), phone: cut(o.customer?.phone, 60) }, method: cut(o.fulfillment?.label, 200), payment: cut(o.payment?.label, 200), delivery: Object.fromEntries(words(o.delivery).map(({ label, value }) => [label, value])), note: cut(o.note, 500) })),
    bookings: read.bookings.map(b => ({ service: b.service_name.slice(0, 200), customer: b.customer_name, contact: cut(b.customer_contact, 200), note: cut(b.notes, 500), startsAt: b.starts_at, endsAt: b.ends_at, status: b.status })),
    questions: read.questions.map(q => ({ question: q.question, status: q.status, at: q.created_at })),
    actions: read.actions.map(({ capability, point, outcome, reason, created_at: at }) => ({ capability, point, outcome, reason, at })),
  };
}
