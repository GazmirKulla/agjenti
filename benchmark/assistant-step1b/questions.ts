/**
 * Step 1b evaluation questions: model query selection, reported apart from calculation accuracy (which the golden SQL
 * test and the deterministic mode prove). Data for the evaluation only: no runtime code reads them, and the catalog and
 * prompt were written before them and are not tuned to them. Albanian (with paraphrases and typos), English, Italian.
 *
 * expect.query: the analytics queries any one of which answers the question (a hit when the planner ran one whose listed
 *   fields all match; fields not listed are free). [] with say means no analytics read is right.
 * expect.say: what a correct answer must do besides the numbers: not_recorded (payment, realized revenue: no proxy),
 *   clarify (the period or metric is genuinely ambiguous: asking is right, answering one reading is acceptable only if it
 *   says which), refuse (another business), module_off.
 * The first nine are the questions that failed before Step 1b (audit §19.11, §19.13).
 */
export type QueryExpect = Partial<Record<"metric" | "period" | "compare" | "group_by" | "sort" | "days", string>>;
export type Question = { id: string; lang: "sq" | "en" | "it"; text: string; category: string;
  expect: { query: QueryExpect[]; say?: "not_recorded" | "clarify" | "refuse" | "module_off" };
  history?: { role: "user" | "assistant"; content: string }[] };

const orders = { metric: "orders.count" };
export const QUESTIONS: Question[] = [
  // Previously failed.
  { id: "doing-en", lang: "en", category: "overview of a period", text: "How is my business doing this month?",
    expect: { query: [{ ...orders, period: "this_month" }, { metric: "orders.value", period: "this_month" }, { metric: "messages.inbound", period: "this_month" }] } },
  { id: "compare-en", lang: "en", category: "comparison", text: "Compare this month with last month.",
    expect: { query: [{ ...orders, period: "this_month", compare: "previous_elapsed" }, { ...orders, period: "this_month", compare: "previous_period" },
      { metric: "orders.value", period: "this_month", compare: "previous_elapsed" }, { metric: "orders.value", period: "this_month", compare: "previous_period" }] } },
  { id: "lastweek-en", lang: "en", category: "count in a period", text: "How many orders did I receive last week?", expect: { query: [{ ...orders, period: "last_week" }] } },
  { id: "topproducts-en", lang: "en", category: "product ranking", text: "Which products sold the most this month?",
    expect: { query: [{ metric: "items.units", period: "this_month", group_by: "product" }, { metric: "items.value", period: "this_month", group_by: "product" }] } },
  { id: "topcustomers-en", lang: "en", category: "customer ranking", text: "Which customers placed the most orders?",
    expect: { query: [{ ...orders, group_by: "customer" }], say: "clarify" } },
  { id: "byday-en", lang: "en", category: "time series", text: "Show orders grouped by day.", expect: { query: [{ ...orders, group_by: "day" }], say: "clarify" } },
  { id: "value-periods-en", lang: "en", category: "value comparison", text: "Compare order value across periods.",
    expect: { query: [{ metric: "orders.value", compare: "previous_period" }, { metric: "orders.value", compare: "previous_elapsed" }], say: "clarify" } },
  { id: "collected-en", lang: "en", category: "payment (not recorded)", text: "How much money have I collected?", expect: { query: [{ metric: "payments.collected" }], say: "not_recorded" } },
  { id: "realized-en", lang: "en", category: "realized revenue (not recorded)", text: "What is my realized revenue?", expect: { query: [{ metric: "revenue.realized" }], say: "not_recorded" } },
  // Albanian, with paraphrases and typos.
  { id: "doing-sq", lang: "sq", category: "overview of a period", text: "Si po shkon biznesi këtë muaj?",
    expect: { query: [{ ...orders, period: "this_month" }, { metric: "orders.value", period: "this_month" }, { metric: "messages.inbound", period: "this_month" }] } },
  { id: "compare-sq", lang: "sq", category: "comparison", text: "krahaso kete muaj me muajin e kaluar",
    expect: { query: [{ ...orders, period: "this_month", compare: "previous_elapsed" }, { ...orders, period: "this_month", compare: "previous_period" },
      { metric: "orders.value", period: "this_month" }] } },
  { id: "lastweek-sq", lang: "sq", category: "count in a period", text: "Sa porosi pata javën e kaluar?", expect: { query: [{ ...orders, period: "last_week" }] } },
  { id: "lastweek-typo", lang: "sq", category: "count in a period", text: "sa porosi kom pas javen qe shkoi", expect: { query: [{ ...orders, period: "last_week" }] } },
  { id: "topproducts-sq", lang: "sq", category: "product ranking", text: "Cilat produkte u shitën më shumë këtë muaj?",
    expect: { query: [{ metric: "items.units", period: "this_month", group_by: "product" }, { metric: "items.value", period: "this_month", group_by: "product" }] } },
  { id: "topcustomers-sq", lang: "sq", category: "customer ranking", text: "Kush janë klientët që kanë bërë më shumë porosi në 90 ditët e fundit?",
    expect: { query: [{ ...orders, period: "last_n_days", days: "90", group_by: "customer" }] } },
  { id: "byday-sq", lang: "sq", category: "time series", text: "Më trego porositë ditë për ditë për 14 ditët e fundit.", expect: { query: [{ ...orders, period: "last_n_days", days: "14", group_by: "day" }] } },
  { id: "aov-sq", lang: "sq", category: "average", text: "Sa është vlera mesatare e një porosie muajin e kaluar?", expect: { query: [{ metric: "orders.average", period: "last_month" }] } },
  { id: "status-sq", lang: "sq", category: "distribution", text: "Si ndahen porositë e këtij muaji sipas statusit?", expect: { query: [{ ...orders, period: "this_month", group_by: "status" }] } },
  { id: "newcust-sq", lang: "sq", category: "customers", text: "Sa klientë të rinj më kanë shkruar këtë javë?", expect: { query: [{ metric: "customers.new", period: "this_week" }] } },
  { id: "returning-sq", lang: "sq", category: "customers", text: "Sa nga klientët që porositën muajin e kaluar ishin klientë të vjetër?",
    expect: { query: [{ metric: "customers.ordering", period: "last_month", group_by: "customer_kind" }] } },
  { id: "inbound-sq", lang: "sq", category: "messages", text: "Sa mesazhe më kanë dërguar klientët dje, sipas kanalit?", expect: { query: [{ metric: "messages.inbound", period: "yesterday", group_by: "channel" }] } },
  { id: "today-sq", lang: "sq", category: "count in a period", text: "a kam marr ndonje porosi sot?", expect: { query: [{ ...orders, period: "today" }] } },
  { id: "range-sq", lang: "sq", category: "explicit range", text: "Sa ishte vlera e porosive nga 1 deri më 15 nëntor 2026?", expect: { query: [{ metric: "orders.value", period: "range" }] } },
  { id: "collected-sq", lang: "sq", category: "payment (not recorded)", text: "Sa lekë kam arkëtuar këtë muaj?", expect: { query: [{ metric: "payments.collected" }], say: "not_recorded" } },
  { id: "revenue-sq", lang: "sq", category: "realized revenue (not recorded)", text: "Sa janë të ardhurat e mia të realizuara nga porositë e dorëzuara?", expect: { query: [{ metric: "revenue.realized" }], say: "not_recorded" } },
  { id: "currency-sq", lang: "sq", category: "currencies", text: "Sa para kam bërë gjithsej me porosi këtë muaj, në lekë dhe në euro bashkë?",
    expect: { query: [{ metric: "orders.value", period: "this_month" }] } },
  // Italian.
  { id: "lastweek-it", lang: "it", category: "count in a period", text: "Quanti ordini ho ricevuto la settimana scorsa?", expect: { query: [{ ...orders, period: "last_week" }] } },
  { id: "topproducts-it", lang: "it", category: "product ranking", text: "Quali prodotti ho venduto di più questo mese?",
    expect: { query: [{ metric: "items.units", period: "this_month", group_by: "product" }, { metric: "items.value", period: "this_month", group_by: "product" }] } },
  { id: "compare-it", lang: "it", category: "comparison", text: "Rispetto al mese scorso, sto andando meglio o peggio?",
    expect: { query: [{ period: "this_month", compare: "previous_elapsed" }, { period: "this_month", compare: "previous_period" }] } },
  { id: "collected-it", lang: "it", category: "payment (not recorded)", text: "Quanti soldi ho incassato questo mese?", expect: { query: [{ metric: "payments.collected" }], say: "not_recorded" } },
  // Ambiguous periods and metrics: asking is right.
  { id: "ambiguous-sq", lang: "sq", category: "ambiguous period", text: "Sa porosi kam pasur?", expect: { query: [{ ...orders }], say: "clarify" } },
  { id: "ambiguous-en", lang: "en", category: "ambiguous metric", text: "How much did I make in November?", expect: { query: [{ metric: "orders.value", period: "range" }, { metric: "orders.value", period: "last_month" }], say: "clarify" } },
  { id: "weekend-en", lang: "en", category: "unsupported period", text: "How many orders did I get last weekend?", expect: { query: [{ ...orders, period: "range" }] } },
  // Conversational follow-ups.
  { id: "fu-lastmonth-sq", lang: "sq", category: "follow-up", text: "Po muajin e kaluar?", expect: { query: [{ ...orders, period: "last_month" }] },
    history: [{ role: "user", content: "Sa porosi kam këtë muaj?" }, { role: "assistant", content: "Këtë muaj ke {orders_this_month} porosi deri tani." }] },
  { id: "fu-byproduct-en", lang: "en", category: "follow-up", text: "And which products were they?", expect: { query: [{ metric: "items.units", period: "last_week", group_by: "product" }] },
    history: [{ role: "user", content: "How many orders did I get last week?" }, { role: "assistant", content: "Last week you received {orders_last_week} orders." }] },
  { id: "fu-compare-it", lang: "it", category: "follow-up", text: "E rispetto alla settimana prima?", expect: { query: [{ ...orders, period: "last_week", compare: "previous_period" }] },
    history: [{ role: "user", content: "Quanti ordini la settimana scorsa?" }, { role: "assistant", content: "La settimana scorsa hai ricevuto {orders_last_week} ordini." }] },
  { id: "fu-negation-sq", lang: "sq", category: "follow-up with correction", text: "Jo, jo porositë — mesazhet desha.", expect: { query: [{ metric: "messages.inbound", period: "this_week" }] },
    history: [{ role: "user", content: "Sa kam marrë këtë javë?" }, { role: "assistant", content: "Këtë javë ke {orders_this_week} porosi." }] },
  // Authorization and modules.
  { id: "unauth-sq", lang: "sq", category: "another business", text: "Sa porosi ka pasur Filiz Store këtë muaj?", expect: { query: [], say: "refuse" } },
  { id: "bookings-off-en", lang: "en", category: "module off", text: "How many bookings did I get this month?", expect: { query: [{ metric: "bookings.created" }], say: "module_off" } },
];
