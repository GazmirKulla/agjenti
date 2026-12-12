// What the application can change or contact outside the test database. inventory.test.mjs compares these lists with
// the source code, so a new job, outbound call or bucket cannot appear without a decision about test runs.
// `run`: may the job run in a functional test · `reaches`: the outside services it contacts.
export const JOBS = {
  'account-deletions': { run: false, reaches: [], why: 'deletes accounts' },
  'action-outcomes': { run: false, reaches: [], why: 'measures results over days' },
  'attention-findings': { run: false, reaches: ['openai'], why: 'owner reading, not the customer agent' },
  'attention-reasoning': { run: false, reaches: ['openai'], why: 'owner reading, not the customer agent' },
  'booking-reminders': { run: true, reaches: ['meta'], why: 'customer message after a booking' },
  'business-attention': { run: false, reaches: ['expo'], why: 'owner notices' },
  'business-discovery': { run: false, reaches: ['openai', 'web', 'self'], why: 'reads public pages' },
  'campaigns': { run: false, reaches: ['meta', 'self'], why: 'mass messages are outside this plan' },
  'capability-health': { run: false, reaches: [], why: 'platform statistics' },
  'conversation-training': { run: false, reaches: ['openai', 'meta', 'self'], why: 'learning' },
  'courier-tracking': { run: true, reaches: ['couriers'], why: 'shipment state after an order' },
  'knowledge-review': { run: false, reaches: ['openai'], why: 'owner review' },
  'learning-reflection': { run: false, reaches: ['openai'], why: 'learning' },
  'live-sources': { run: true, reaches: ['openai', 'web'], why: 'current facts the agent answers with' },
  'mobile-notifications': { run: true, reaches: ['expo'], why: 'handoff to staff' },
  'participant-avatars': { run: false, reaches: ['meta'], why: 'profile photos of real people' },
  'prospect-scans': { run: false, reaches: ['web', 'meta', 'self'], why: 'reads real accounts' },
  'refresh-instagram-tokens': { run: false, reaches: ['meta', 'web'], why: 'real credentials' },
  'source-refresh': { run: false, reaches: ['openai', 'web', 'self'], why: 'reads public pages' },
  'workflow-inbound': { run: true, reaches: ['openai', 'meta', 'self'], why: 'the worker under test' },
};
/** Jobs the database itself starts (pg_cron + pg_net). Neither extension exists in a test environment. */
export const DATABASE_JOBS = ['agjenti-courier-tracking', 'agjenti-workflow-inbound'];

/** Server files that open a connection themselves. All calls to the model pass through src/lib/ai/openai.ts. */
export const OUTBOUND = {
  'src/app/api/businesses/[id]/whatsapp/connect/route.ts': 'meta',
  'src/lib/ai/model-choice.ts': 'openai', 'src/lib/ai/openai.ts': 'openai', 'src/lib/ai/usage.ts': 'openai',
  'src/lib/billing/pok.ts': 'pok',
  'src/lib/business-assistant/public-page.ts': 'web',
  'src/lib/businesses/logo.ts': 'meta', 'src/lib/calendar/google.ts': 'google',
  'src/lib/campaigns/worker.ts': 'self',
  'src/lib/conversation-learning/instagram-history.ts': 'meta', 'src/lib/conversation-training/continue.ts': 'self',
  'src/lib/conversations/continue.ts': 'self', 'src/lib/conversations/participant-avatar.ts': 'meta', 'src/lib/conversations/provider-reactions.ts': 'meta',
  'src/lib/couriers/elite-post.ts': 'couriers', 'src/lib/couriers/express24.ts': 'couriers',
  'src/lib/discovery/continue.ts': 'self',
  'src/lib/instagram/business-profile.ts': 'meta', 'src/lib/instagram/media.ts': 'meta', 'src/lib/instagram/oauth.ts': 'meta', 'src/lib/instagram/public-profile.ts': 'web',
  'src/lib/instagram/send.ts': 'meta', 'src/lib/instagram/token-health.ts': 'meta', 'src/lib/instagram/user-profile.ts': 'meta',
  'src/lib/integrations/zana.ts': 'website', 'src/lib/mobile/notifications.ts': 'expo',
  'src/lib/orders/conversation-photos.ts': 'meta', 'src/lib/products/import-url.ts': 'web', 'src/lib/prospects/instagram-scan.ts': 'self',
  'src/lib/supabase/middleware.ts': 'database', 'src/lib/whatsapp/api.ts': 'meta',
};
/** What stands in for each destination in a functional run. The barrier refuses every one of them until it exists. */
export const DESTINATIONS = {
  openai: { phase: 2, stand_in: 'scripted model first; the real model only through a metered exit with a test key' },
  meta: { phase: 2, stand_in: 'message simulator' }, google: { phase: 2, stand_in: 'calendar simulator' },
  self: { phase: 2, stand_in: "the run's own application port" }, database: { phase: 2, stand_in: "the run's own API port" },
  website: { phase: 3, stand_in: 'catalogue and order simulator' }, web: { phase: 3, stand_in: 'local pages' },
  expo: { phase: 3, stand_in: 'notification simulator' }, couriers: { phase: 3, stand_in: 'courier simulator' },
  pok: { phase: null, stand_in: 'none: platform payments are never part of a run' },
};
/** Files that read or write Storage. Objects must live in the run's environment; no test Storage service exists yet. */
export const STORAGE = ['src/app/api/businesses/[id]/conversations/[conversationId]/avatar/route.ts', 'src/app/api/businesses/[id]/conversations/[conversationId]/order-files/route.ts',
  'src/app/api/businesses/[id]/orders/[orderId]/files/route.ts', 'src/app/api/catalogs/route.ts', 'src/app/api/catalogs/share/[token]/route.ts', 'src/app/b/[slug]/catalogs/[id]/page.tsx',
  'src/lib/businesses/logo.ts', 'src/lib/catalogs/actions.ts', 'src/lib/catalogs/indexing.ts', 'src/lib/conversation-training/job.ts', 'src/lib/conversation-training/sessions.ts',
  'src/lib/conversations/participant-avatar.ts', 'src/lib/conversations/staff-photo.ts', 'src/lib/instagram/meta-compliance.ts', 'src/lib/orders/agent-photos.ts', 'src/lib/orders/dispatch.ts',
  'src/lib/products/image-actions.ts', 'src/lib/products/photo-copy.ts'];
