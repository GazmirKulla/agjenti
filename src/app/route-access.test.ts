import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Who may call each route, and the check that enforces it. Every route.ts must be listed: a new route fails here
 * until it says who may call it, and a route fails when its handler no longer reaches the check it names (in the
 * route file, or in the lib function named by `via`). This reads the code; it does not replace the route's own tests.
 */
const KINDS = {
  business: "a member of the business named in the request (or a platform admin)",
  admin: "a platform admin",
  user: "the signed-in user, for their own account",
  cron: "the scheduler, with CRON_SECRET",
  signed: "a provider or link whose signature or shared secret is verified",
  provider: "a provider notice whose content is re-read from the provider, never trusted",
  token: "whoever holds an unguessable token or code",
  oauth: "a sign-in flow whose code or session the identity provider verifies",
  public: "anyone; the reason says why that is safe",
} as const;
type Kind = keyof typeof KINDS;

/** How a check shows in code: a call, an environment secret, or a column the lookup is keyed on. */
const CHECKS: Record<string, { form: "call" | "env" | "literal"; kinds: Kind[]; scopes?: true }> = {
  requireBusinessAccess: { form: "call", kinds: ["business"], scopes: true },
  transportAccess: { form: "call", kinds: ["business"], scopes: true },
  mobileInboxAccess: { form: "call", kinds: ["business"], scopes: true },
  catalogAccess: { form: "call", kinds: ["business"], scopes: true },
  canAccess: { form: "call", kinds: ["business"], scopes: true },
  requireActionAccess: { form: "call", kinds: ["business"], scopes: true },
  assertImportAccess: { form: "call", kinds: ["business"], scopes: true },
  // Some routes keyed by business id look the membership up themselves, after letting platform admins through.
  business_users: { form: "literal", kinds: ["business"], scopes: true },
  isPlatformAdmin: { form: "call", kinds: ["business", "admin"] },
  getSessionUser: { form: "call", kinds: ["business", "user"] },
  getRequestUser: { form: "call", kinds: ["user"] },
  authenticatedReadClient: { form: "call", kinds: ["business", "user"] },
  CRON_SECRET: { form: "env", kinds: ["cron"] },
  verifyMetaSignatureAny: { form: "call", kinds: ["signed"] },
  parseMetaSignedRequest: { form: "call", kinds: ["signed"] },
  verifyAvatarLink: { form: "call", kinds: ["signed"] },
  loadBusinessApiSecret: { form: "call", kinds: ["signed"] },
  timingSafeEqual: { form: "call", kinds: ["signed"] },
  "hub.verify_token": { form: "literal", kinds: ["signed"] },
  getOrder: { form: "call", kinds: ["provider"] },
  share_token: { form: "literal", kinds: ["token"] },
  // The shared live sessions (src/lib/live-assistant/shared.ts): each looks the room up by its token, and report and end also by the main device's key.
  listen: { form: "call", kinds: ["token"] },
  report: { form: "call", kinds: ["token"] },
  command: { form: "call", kinds: ["token"] },
  end: { form: "call", kinds: ["token"] },
  photo: { form: "call", kinds: ["token"] },
  addPhoto: { form: "call", kinds: ["token"] },
  confirmation_code: { form: "literal", kinds: ["token"] },
  verifyOAuthState: { form: "call", kinds: ["oauth"] },
  exchangeCodeForSession: { form: "call", kinds: ["oauth"] },
  verifyOtp: { form: "call", kinds: ["oauth"] },
  getUser: { form: "call", kinds: ["oauth"] },
};

type Access = { kind: Kind; checks?: string[]; via?: [module: string, fn: string]; reason?: string };
type Entry = Access | Partial<Record<Method, Access>>;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
type Method = (typeof METHODS)[number];

/** Keyed by the route's folder under src/app. */
const ROUTES: Record<string, Entry> = {
  "api/account/deletion": { kind: "user", checks: ["getRequestUser"] },
  "api/admin/businesses/[id]/attention-detectors": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/businesses/[id]/attention-auto-reading": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/businesses/[id]/attention-understanding": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/businesses/[id]/features": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/businesses/[id]/members": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/businesses": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/admin/intelligence-lab/runs": { kind: "admin", checks: ["isPlatformAdmin"] },
  "api/agent-testing/runner": { kind: "signed", checks: ["timingSafeEqual"] },
  "api/agent-real/turns": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/agent-test/turns": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/agent-test/upload": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/billing/card": { kind: "user", checks: ["getRequestUser"] },
  "api/billing/payments/[id]/sync": { kind: "user", checks: ["getRequestUser"] },
  "api/billing/payments": { kind: "user", checks: ["getRequestUser"] },
  "api/business-assistant/attention": {
    GET: { kind: "business", via: ["@/lib/business-assistant/attention", "loadAttention"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
    POST: { kind: "business", via: ["@/lib/business-assistant/attention", "recordAttentionFeedback"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  },
  "api/business-assistant/interaction": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-assistant/operation": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-assistant/attention/detail": { kind: "business", via: ["@/lib/business-assistant/attention-subjects", "loadAttentionDetail"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  "api/business-assistant/attention/understand": { kind: "business", via: ["@/lib/business-assistant/attention-subjects", "authorizeAttentionSource"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  "api/business-assistant/attention/actions": {
    GET: { kind: "business", via: ["@/lib/business-assistant/proactive-actions-service", "loadActions"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
    POST: { kind: "business", via: ["@/lib/business-assistant/proactive-actions-service", "decideAction"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  },
  "api/business-assistant/attention/learning": {
    GET: { kind: "business", via: ["@/lib/business-assistant/proactive-actions-service", "ownerAccess"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
    POST: { kind: "business", via: ["@/lib/business-assistant/proactive-actions-service", "ownerAccess"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  },
  "api/business-assistant/attention/findings": {
    GET: { kind: "business", via: ["@/lib/business-assistant/attention-findings-service", "loadFindings"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
    POST: { kind: "business", via: ["@/lib/business-assistant/attention-findings-service", "recordFindingChoice"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  },
  "api/business-assistant/attention/reading-feedback": { kind: "business", via: ["@/lib/business-assistant/attention-subjects", "authorizeAttentionSource"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  "api/business-assistant/briefing": { kind: "business", via: ["@/lib/business-assistant/briefing", "loadBriefing"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  "api/business-assistant/capability-activation": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-assistant/conversations": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-assistant/inbox": { kind: "business", via: ["@/lib/business-assistant/recent-inbox", "loadRecentInbox"], checks: ["authenticatedReadClient", "requireBusinessAccess"] },
  "api/business-assistant": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-assistant/upload": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-discovery": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-modules": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-onboarding": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/business-sources": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/businesses/[id]/catalog": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/conversations/[conversationId]/[action]": { kind: "business", checks: ["canAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/avatar": { kind: "signed", checks: ["verifyAvatarLink"] },
  "api/businesses/[id]/conversations/[conversationId]/booking": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/context": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/customer": { kind: "business", checks: ["canAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/history": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/messages": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/order-files": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/order": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/order/delivery": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/orders": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/conversations/[conversationId]/prefill": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/product-photos": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/products": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/reactions": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/suggestion": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/conversations/[conversationId]/suggestion/events": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/delete": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/inbox/version": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/instagram/disconnect": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/integrations/probe": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/orders/[orderId]/files": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/orders/[orderId]": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/orders/[orderId]/status": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/orders/sync": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/orders/[orderId]/shipment": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/orders/[orderId]/shipment/label": { kind: "business", checks: ["transportAccess"] },
  "api/businesses/[id]/whatsapp/connect": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/businesses/[id]/whatsapp/disconnect": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/calendar/google/callback": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/calendar/google/connect": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/campaigns": { kind: "business", checks: ["transportAccess"] },
  "api/catalogs/[id]/index": { kind: "business", checks: ["catalogAccess"] },
  "api/catalogs": { kind: "business", checks: ["catalogAccess"] },
  "api/catalogs/share/[token]": { kind: "token", checks: ["share_token"] },
  "api/conversation-training": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/cron/account-deletions": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/booking-reminders": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/attention-findings": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/action-outcomes": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/learning-reflection": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/business-attention": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/business-discovery": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/campaigns": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/capability-health": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/conversation-training": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/knowledge-review": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/live-sources": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/mobile-notifications": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/participant-avatars": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/attention-reasoning": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/courier-tracking": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/prospect-scans": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/refresh-instagram-tokens": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/source-refresh": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/cron/workflow-inbound": { kind: "cron", checks: ["CRON_SECRET"] },
  "api/instagram/oauth/callback": { kind: "oauth", checks: ["verifyOAuthState"] },
  "api/instagram/oauth/start": { kind: "business", checks: ["isPlatformAdmin", "business_users"] },
  "api/integrations/[businessId]/order-status": { kind: "signed", checks: ["loadBusinessApiSecret", "timingSafeEqual"] },
  "api/meta/data-deletion": { POST: { kind: "signed", checks: ["parseMetaSignedRequest"] }, GET: { kind: "token", via: ["@/lib/instagram/meta-compliance", "getDataDeletionStatus"], checks: ["confirmation_code"] } },
  "api/meta/deauthorize": { kind: "signed", checks: ["parseMetaSignedRequest"] },
  "api/live-assistant/session": { kind: "user", checks: ["getRequestUser"] },
  "api/live-assistant/shared": { kind: "user", checks: ["getRequestUser"] },
  "api/live-assistant/shared/[token]": {
    GET: { kind: "token", checks: ["listen"] }, PUT: { kind: "token", checks: ["report"] },
    POST: { kind: "token", checks: ["command"] }, DELETE: { kind: "token", checks: ["end"] },
  },
  "api/live-assistant/shared/[token]/photos/[photo]": { GET: { kind: "token", checks: ["photo"] }, PUT: { kind: "token", checks: ["addPhoto"] } },
  "api/live-assistant/speakers": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/bootstrap": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/businesses": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/agent-action": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/auto-reply": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/devices": { kind: "user", checks: ["getRequestUser"] },
  "api/mobile/notification-preferences": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/mobile/home": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/mobile/home/work": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/mobile/import": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/mobile/inbox/[conversationId]": { kind: "business", checks: ["mobileInboxAccess"] },
  "api/mobile/inbox": { kind: "business", checks: ["mobileInboxAccess"] },
  "api/onboarding/product-structure": { kind: "business", checks: ["requireBusinessAccess"] },
  "api/webhooks/meta": { GET: { kind: "signed", via: ["@/lib/instagram/meta-webhook", "handleMetaVerification"], checks: ["hub.verify_token"] }, POST: { kind: "signed", checks: ["verifyMetaSignatureAny"] } },
  "api/webhooks/elite-post/[accountId]": { kind: "signed", via: ["@/lib/couriers/webhook", "verifyElitePostSignature"], checks: ["timingSafeEqual"] },
  "api/webhooks/pok": { kind: "provider", via: ["@/lib/billing/payments", "syncPlanPayment"], checks: ["getOrder"] },
  "api/workflows/visual": { kind: "business", via: ["@/lib/workflows/visual/save-service", "mutateVisualWorkflow"], checks: ["getSessionUser", "requireBusinessAccess"] },
  "auth/apple": { kind: "public", reason: "Starts sign-in with Apple; the provider and auth/callback verify the user." },
  "auth/callback": { kind: "oauth", checks: ["exchangeCodeForSession", "verifyOtp"] },
  "auth/continue": { kind: "user", checks: ["getSessionUser"] },
  "auth/google": { kind: "public", reason: "Starts sign-in with Google; the provider and auth/callback verify the user." },
  "auth/mobile/continue": { kind: "user", checks: ["getSessionUser"] },
  "auth/mobile/session": { kind: "oauth", checks: ["getUser"] },
};

type Reached = { calls: Set<string>; envs: Set<string>; literals: Set<string>; imports: Map<string, string> };

/** What each named top-level declaration reaches, following the file's own functions and constants it uses. */
export function reachable(source: string, names: string[], file = "route.ts") {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const locals = new Map<string, ts.Node>(), exported = new Map<string, ts.Node | null>(), imports = new Map<string, string>();
  for (const st of sf.statements) {
    const isExported = ts.canHaveModifiers(st) && ts.getModifiers(st)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(st) && st.importClause && ts.isStringLiteral(st.moduleSpecifier)) {
      const from = st.moduleSpecifier.text;
      if (st.importClause.name) imports.set(st.importClause.name.text, from);
      const bindings = st.importClause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) bindings.elements.forEach(e => imports.set(e.name.text, from));
    }
    if (ts.isFunctionDeclaration(st) && st.name) { locals.set(st.name.text, st); if (isExported) exported.set(st.name.text, st); }
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations)
      if (ts.isIdentifier(d.name) && d.initializer) { locals.set(d.name.text, d.initializer); if (isExported) exported.set(d.name.text, d.initializer); }
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause))
      for (const e of st.exportClause.elements) exported.set(e.name.text, st.moduleSpecifier ? null : locals.get((e.propertyName ?? e.name).text) ?? null);
  }
  const reach = (start: ts.Node): Reached => {
    const out: Reached = { calls: new Set(), envs: new Set(), literals: new Set(), imports };
    const seen = new Set<ts.Node>();
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        if (ts.isIdentifier(callee)) out.calls.add(callee.text);
        else if (ts.isPropertyAccessExpression(callee)) out.calls.add(callee.name.text);
      }
      if (ts.isPropertyAccessExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.getText() === "process.env") out.envs.add(n.name.text);
      if (ts.isStringLiteralLike(n)) out.literals.add(n.text);
      if (ts.isIdentifier(n)) { const local = locals.get(n.text); if (local && !seen.has(local)) { seen.add(local); walk(local); } }
      ts.forEachChild(n, walk);
    };
    seen.add(start); walk(start);
    return out;
  };
  return Object.fromEntries(names.filter(name => exported.has(name)).map(name => {
    const node = exported.get(name);
    return [name, node ? reach(node) : null];
  })) as Record<string, Reached | null>;
}

const present = (reached: Reached, check: string) => {
  const form = CHECKS[check]?.form;
  return form === "call" ? reached.calls.has(check) : form === "env" ? reached.envs.has(check) : form === "literal" ? reached.literals.has(check) : false;
};

function moduleFile(specifier: string) {
  const base = specifier.replace(/^@\//, "src/");
  return [".ts", ".tsx", "/index.ts"].map(ext => base + ext).find(existsSync);
}

/** The problems with one handler's access, or none. */
function problems(method: string, access: Access | undefined, reached: Reached | null): string[] {
  if (!access) return [`${method}: no access listed`];
  if (!reached) return [`${method}: re-exported handlers are not read; define the handler in the route file`];
  if (!(access.kind in KINDS)) return [`${method}: unknown kind ${access.kind}`];
  const checks = access.checks ?? [];
  if (access.kind === "public") return access.reason?.trim() && !checks.length && !access.via ? [] : [`${method}: public needs a reason and no checks`];
  const out: string[] = [];
  if (!checks.length) out.push(`${method}: ${access.kind} needs the check that enforces it`);
  for (const check of checks) if (!CHECKS[check]?.kinds.includes(access.kind)) out.push(`${method}: ${check} is not a ${access.kind} check`);
  if (access.kind === "business" && !checks.some(check => CHECKS[check]?.scopes)) out.push(`${method}: business access needs a check scoped to the business`);
  let target = reached;
  if (access.via) {
    const [module, fn] = access.via;
    if (reached.imports.get(fn) !== module || !reached.calls.has(fn)) return [...out, `${method}: does not call ${fn} from ${module}`];
    const file = moduleFile(module);
    const inner = file ? reachable(readFileSync(file, "utf8"), [fn], file)[fn] : null;
    if (!inner) return [...out, `${method}: ${fn} not found as an export of ${module}`];
    target = inner;
  }
  for (const check of checks) if (!present(target, check)) out.push(`${method}: ${check} is not reached${access.via ? ` in ${access.via[1]}` : ""}`);
  return out;
}

const routeFiles = (readdirSync("src/app", { recursive: true }) as string[])
  .filter(file => file.endsWith("route.ts")).map(file => file.replace(/\\/g, "/")).sort();
const keyOf = (file: string) => file.replace(/\/?route\.ts$/, "");

describe("route access", () => {
  it("lists every route, and no route that no longer exists", () => {
    const keys = routeFiles.map(keyOf);
    expect(keys.filter(key => !(key in ROUTES))).toEqual([]);
    expect(Object.keys(ROUTES).filter(key => !keys.includes(key))).toEqual([]);
  });

  it.each(routeFiles)("%s reaches the check its access names", file => {
    const entry = ROUTES[keyOf(file)];
    if (!entry) return;
    const handlers = reachable(readFileSync(join("src/app", file), "utf8"), [...METHODS], file);
    expect(Object.keys(handlers).length).toBeGreaterThan(0);
    const single = "kind" in entry;
    const found = Object.entries(handlers).flatMap(([method, reached]) =>
      problems(method, single ? entry as Access : (entry as Partial<Record<Method, Access>>)[method as Method], reached));
    if (!single) for (const method of Object.keys(entry)) if (!(method in handlers)) found.push(`${method}: listed but not exported`);
    expect(found).toEqual([]);
  });
});

describe("the access reader", () => {
  const route = (body: string) => `import { requireBusinessAccess } from "@/lib/tenant/access";\n${body}`;
  const check = (source: string, access: Access) => Object.entries(reachable(source, [...METHODS])).flatMap(([m, r]) => problems(m, access, r));
  const business: Access = { kind: "business", checks: ["requireBusinessAccess"] };

  it("follows wrapped handlers and the file's own helpers", () => {
    expect(check(route(`async function gate(s) { return requireBusinessAccess("u", s); }
      async function handle(request) { await gate("x"); return new Response(); }
      export const POST = wrap(handle);`), business)).toEqual([]);
  });

  it("fails a handler that does not reach its check, even when another handler does", () => {
    expect(check(route(`export async function GET() { await requireBusinessAccess("u", "s"); return new Response(); }
      export async function POST() { return new Response(); }`), business)).toEqual(["POST: requireBusinessAccess is not reached"]);
  });

  it("does not count a check that is only imported or named", () => {
    expect(check(route(`export async function GET() { const f = requireBusinessAccess; return new Response(); }`), business))
      .toEqual(["GET: requireBusinessAccess is not reached"]);
  });

  it("refuses kinds without a fitting check, business access without scoping, and public access without a reason", () => {
    const source = `export async function GET() { return new Response(); }`;
    expect(check(source, { kind: "admin", checks: ["requireBusinessAccess"] })).toEqual(["GET: requireBusinessAccess is not a admin check", "GET: requireBusinessAccess is not reached"]);
    expect(check(source, { kind: "business", checks: ["isPlatformAdmin"] })).toEqual(["GET: business access needs a check scoped to the business", "GET: isPlatformAdmin is not reached"]);
    expect(check(source, { kind: "public" })).toEqual(["GET: public needs a reason and no checks"]);
  });
});
