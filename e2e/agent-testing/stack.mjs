// The running system of one test run: the real application and its worker, real PostgREST over the run's database,
// and simulators for Meta and the model. Only the simulators are not the production code.
import http from 'node:http';
import { createCipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, cpSync, existsSync, openSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { root, safeEnv } from '../local.mjs';
import { applicationEnv, runKey, spawnInside } from './barrier.mjs';
import { literal, query, recordProcess, verify } from './environment.mjs';

const PROVIDER = 55325; // With the two below, the only ports e2e/network-guard.cjs lets a test process use.
const TOKEN = 'synthetic-transport-local-only'; // The only credential the guard forwards to the simulator.
const postgrest = process.env.ATEST_POSTGREST ?? ['/opt/homebrew/bin/postgrest', '/usr/local/bin/postgrest'].find(existsSync);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export async function until(what, probe, timeoutMs = 60000, everyMs = 100) {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await wait(everyMs)) { const value = await probe(); if (value) return value; }
  throw new Error(`atest_timeout:${what}`);
}
const listen = (handler, port) => new Promise((resolve, reject) => {
  const server = http.createServer(handler).once('error', reject);
  // A busy port stops the run: the listener may belong to someone else.
  server.listen(port, '127.0.0.1', () => resolve(server));
});
const body = async request => { const parts = []; for await (const part of request) parts.push(part); return Buffer.concat(parts); };
const reply = (response, status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };

/** Google Calendar as the application uses it: busy times, and events by the id the application chooses. */
function calendar(request, response, payload, provider) {
  const { pathname } = new URL(request.url, 'http://local'), events = provider.calendar;
  const busy = () => [...events.values()].filter(e => e.status !== 'cancelled').map(e => ({ start: e.start.dateTime, end: e.end.dateTime }));
  if (pathname.endsWith('/freeBusy')) return reply(response, 200, { calendars: Object.fromEntries(payload.items.map(({ id }) => [id, { busy: busy() }])) });
  const id = pathname.match(/\/events\/([^/]+)$/)?.[1];
  if (!id && request.method === 'GET') return reply(response, 200, { timeZone: 'Europe/Tirane', items: [...events.values()] });
  if (!id && request.method === 'POST') {
    if (events.has(payload.id)) return reply(response, 409, { error: { code: 409 } });
    events.set(payload.id, payload);
    return reply(response, 200, payload);
  }
  if (!events.has(id)) return reply(response, 404, { error: { code: 404 } });
  if (request.method === 'DELETE') { events.delete(id); response.writeHead(204); return response.end(); }
  if (request.method === 'PATCH') events.set(id, { ...events.get(id), ...payload });
  return reply(response, 200, events.get(id));
}

/**
 * `model` answers from a script; `forward` sends the request on to the real one (real-model.mjs). `panel` starts the
 * owner's side instead, on its own ports: { userId, runnerToken } is an invented platform admin, signed in by cookie.
 */
export async function startStack(environment, { model, forward, panel }) {
  const [APP, API] = panel ? [3113, 55331] : [3103, 55321];
  const recorded = verify(environment); // Never start on a database that is not this run's.
  if (!postgrest) throw new Error('atest_postgrest_required');
  const { directory, testRunId, secret } = environment;
  const children = new Set(), servers = [], refused = [];
  /** What the outside world was asked to do. `fault` decides how the next send ends. */
  const provider = { sends: [], calls: [], errors: [], fault: null, calendar: new Map(), accounts: new Map() };
  const session = panel && { access_token: runKey('authenticated', testRunId, secret), token_type: 'bearer', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, refresh_token: 'none',
    user: { id: panel.userId, aud: 'authenticated', role: 'authenticated', email: 'admin@synthetic.invalid', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
  const start = (name, exe, args, scope, options) => {
    const log = openSync(path.join(directory, `${name}.log`), 'a');
    const child = spawnInside(exe, args, { directory, ...scope }, { stdio: ['ignore', log, log], detached: true, ...options });
    closeSync(log); // The child has its own copy; ours would count as a user of the directory.
    children.add(child);
    recordProcess(environment, child.pid);
    child.once('exit', () => children.delete(child));
    return child;
  };
  // The whole group: the application runs its server in a child process.
  const kill = child => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', resolve);
    try { process.kill(-child.pid, 'SIGKILL'); } catch { resolve(); }
  });
  const stop = async () => {
    await Promise.all([...children].map(kill));
    await Promise.all(servers.map(server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); })));
  };
  try {
    const socketPath = path.join(directory, 'rest.sock');
    start('postgrest', postgrest, [], {}, { env: { ...safeEnv(), PGRST_DB_URI: `postgresql://authenticator@/postgres?host=${directory}&port=55443`, PGRST_DB_SCHEMAS: 'public',
      PGRST_DB_ANON_ROLE: 'anon', PGRST_DB_EXTRA_SEARCH_PATH: 'public,extensions', PGRST_JWT_SECRET: secret, PGRST_DB_MAX_ROWS: '1000', PGRST_SERVER_UNIX_SOCKET: socketPath } });
    // Supabase's address for PostgREST. Auth, Storage and Realtime do not exist here: a call to them is refused and reported.
    servers.push(await listen((request, response) => {
      if (panel && request.url === '/auth/v1/user' && request.headers.authorization === `Bearer ${session.access_token}`) return reply(response, 200, session.user);
      if (!request.url.startsWith('/rest/v1/')) { refused.push(`${request.method} ${request.url.split('?')[0]}`); return reply(response, 501, { message: 'atest_service_not_available' }); }
      const upstream = http.request({ socketPath, path: request.url.slice('/rest/v1'.length), method: request.method, headers: request.headers },
        answer => { response.writeHead(answer.statusCode, answer.headers); answer.pipe(response); });
      upstream.on('error', () => response.headersSent ? response.destroy() : reply(response, 503, { message: 'atest_rest_unavailable' }));
      request.pipe(upstream);
    }, API));
    if (!panel) servers.push(await listen(async (request, response) => {
      const payload = JSON.parse((await body(request)).toString() || '{}');
      if (forward && request.url.startsWith('/v1/') && request.headers.authorization === 'Bearer synthetic-r3-local-only') {
        const answer = await forward(request.url, payload);
        if (answer.status !== 200) provider.errors.push(answer.body.error.message);
        return reply(response, answer.status, answer.body);
      }
      if (request.url === '/v1/responses' && request.headers.authorization === 'Bearer synthetic-r3-local-only') {
        try {
          const value = await model(payload.text?.format?.name, payload, provider);
          const text = typeof value === 'string' ? value : JSON.stringify(value);
          provider.calls.push({ schema: payload.text?.format?.name, input: payload.input, output: value });
          return reply(response, 200, { id: `scripted-${provider.calls.length}`, object: 'response', model: 'scripted', status: 'completed',
            output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 } });
        } catch (error) { provider.errors.push(error.message); return reply(response, 400, { error: { message: error.message } }); }
      }
      if (request.url === '/meta/instagram' && request.headers.authorization === `Bearer ${TOKEN}` && payload.message) {
        const fault = provider.fault; provider.fault = null;
        const sent = { id: `synthetic-out-${randomUUID()}`, to: payload.recipient?.id, text: payload.message.text ?? null, attachment: payload.message.attachment?.type ?? null, fault };
        provider.sends.push(sent);
        if (fault === 'uncertain') return request.socket.destroy(); // Received, and the answer was lost.
        if (fault === 'refused') return reply(response, 400, { error: { code: 100, message: 'Synthetic refusal' } });
        return reply(response, 200, { recipient_id: sent.to, message_id: sent.id });
      }
      if (request.url.startsWith('/google/') && request.headers.authorization === `Bearer ${TOKEN}`) return calendar(request, response, payload, provider);
      const account = /^\/meta\/instagram\/profile\/([a-z0-9-]+)$/.exec(request.url)?.[1];
      if (account) return provider.accounts.has(account) ? reply(response, 200, provider.accounts.get(account)) : reply(response, 404, { error: { message: 'Synthetic account without a name' } });
      // Typing and read marks are shown to the customer but are not messages.
      if (request.url === '/meta/instagram' && payload.sender_action) return reply(response, 200, { recipient_id: payload.recipient?.id });
      refused.push(`${request.method} ${request.url}`);
      return reply(response, 501, { error: { message: 'atest_not_simulated' } });
    }, PROVIDER));
    await until('postgrest', () => fetch(`http://127.0.0.1:${API}/rest/v1/`, { headers: { authorization: `Bearer ${runKey('service_role', testRunId, secret)}` } }).then(r => r.ok, () => false));

    const encryptionKey = randomBytes(32), cronSecret = randomBytes(24).toString('hex'), webhookSecret = randomBytes(24).toString('hex');
    const checked = applicationEnv({ NEXT_PUBLIC_APP_URL: `http://localhost:${APP}`, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${API}`, NEXT_PUBLIC_SUPABASE_ANON_KEY: runKey('anon', testRunId, secret),
      SUPABASE_SERVICE_ROLE_KEY: runKey('service_role', testRunId, secret), TOKEN_ENCRYPTION_KEY: encryptionKey.toString('hex'), CRON_SECRET: cronSecret, ...(panel ? { AGENT_TEST_RUNNER_TOKEN: panel.runnerToken } : {}) }, { testRunId, secret, ports: [APP, API] });
    const env = { ...checked, ...(panel ? { E2E_PANEL: 'synthetic' } : {}), OPENAI_API_KEY: 'synthetic-r3-local-only', OPENAI_BASE_URL: `http://127.0.0.1:${PROVIDER}/v1`, E2E_R3_PROVIDER: 'synthetic', E2E_TRANSPORT_PROVIDER: 'synthetic',
      META_APP_SECRET: webhookSecret, INSTAGRAM_APP_SECRET: webhookSecret, NODE_OPTIONS: `--require=${path.join(root, 'e2e/network-guard.cjs')}` };
    // The checkout as it is, uncommitted changes included; no settings file can be among the copied names.
    const app = path.join(directory, 'app');
    for (const name of ['src', 'public', 'prompts', 'rrjedhat', 'config', 'package.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs']) cpSync(path.join(root, name), path.join(app, name), { recursive: true });
    if (!existsSync(path.join(app, 'node_modules'))) symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'dir');
    let application;
    const startApplication = async () => {
      application = start('app', process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(APP)], { ports: [APP, API, PROVIDER] }, { cwd: app, env });
      // The first answer compiles the route, so later measurements and timeouts are the application's own.
      await until('application', () => fetch(`http://localhost:${APP}/api/webhooks/meta`).then(r => r.status === 403, () => false), 180000);
    };
    await startApplication();

    const sealed = () => {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey, iv), data = Buffer.concat([cipher.update(TOKEN), cipher.final()]);
      return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
    };
    return {
      ...recorded, provider, refused, stop, address: `http://localhost:${APP}`,
      /** The panel's sign-in, as @supabase/ssr keeps it. */
      cookie: session && `sb-127-auth-token=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`,
      /** Connects an invented Instagram account to the imported business. */
      connect(businessId) {
        const id = randomUUID(), account = `synthetic-transport-${randomUUID()}`;
        query(environment, `insert into instagram_connections(id,business_id,ig_user_id,access_token_ciphertext,status) values('${id}','${businessId}','${account}',${literal(sealed())},'connected'); update businesses set auto_reply=true where id='${businessId}';`, { user: 'postgres' });
        return { id, account, businessId };
      },
      connectCalendar(businessId) {
        query(environment, `insert into google_calendar_connections(business_id,calendar_id,calendar_name,access_token_encrypted,refresh_token_encrypted,expires_at)
          values('${businessId}','synthetic-calendar','Kalendari i provës',${literal(sealed())},${literal(sealed())},now()+interval '1 day');`, { user: 'postgres' });
      },
      /** A customer's message as Meta delivers it: signed, to the real webhook. The same `mid` is the same message. */
      async deliver(connection, person, text, { mid = `synthetic-in-${randomUUID()}`, signature } = {}) {
        const raw = JSON.stringify({ object: 'instagram', entry: [{ id: connection.account, messaging: [{ sender: { id: person }, recipient: { id: connection.account }, timestamp: Date.now(), message: { mid, text } }] }] });
        const response = await fetch(`http://localhost:${APP}/api/webhooks/meta`, { method: 'POST', body: raw,
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature ?? `sha256=${createHmac('sha256', webhookSecret).update(raw).digest('hex')}` } });
        return { status: response.status, mid };
      },
      /** The scheduled worker, started by hand: no scheduler exists in a run. */
      work: () => fetch(`http://localhost:${APP}/api/cron/workflow-inbound`, { headers: { authorization: `Bearer ${cronSecret}` } }).then(r => r.status),
      /** The process disappears at once, as on a crash: nothing is released or finished. */
      crash: () => kill(application),
      restart: startApplication,
      log: name => existsSync(path.join(directory, `${name}.log`)) ? readFileSync(path.join(directory, `${name}.log`), 'utf8') : '',
    };
  } catch (error) { await stop(); throw error; }
}
