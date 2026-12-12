// The Intelligence Lab on this machine, over a disposable database with the synthetic business and an invented admin.
//   node --no-warnings e2e/agent-testing/panel.mjs            (free: shows the page; a test started there waits)
//   node --no-warnings e2e/agent-testing/panel.mjs --run      (also runs what is started there, with the real model)
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { destroy, provision, query } from './environment.mjs';
import { realModel, testKey } from './real-model.mjs';
import { panel as panelClient, takeOne } from './runner.mjs';
import { startStack } from './stack.mjs';
import { SOURCE, seedSource } from './synthetic-source.mjs';

export const ADMIN = 'a0000000-0000-4000-8000-000000000001', SECOND_ADMIN = 'a0000000-0000-4000-8000-000000000002';
export async function startPanel() {
  const environment = provision();
  try {
    seedSource(environment, { published: false });
    for (const [id, email] of [[ADMIN, 'admin@synthetic.invalid'], [SECOND_ADMIN, 'second@synthetic.invalid']])
      query(environment, `insert into auth.users(id,email) values('${id}','${email}') on conflict do nothing; insert into profiles(id,email,display_name) values('${id}','${email}','Administrator prove') on conflict do nothing; insert into platform_admins(user_id) values('${id}');`, { user: 'postgres' });
    const runnerToken = randomBytes(32).toString('hex');
    const stack = await startStack(environment, { panel: { userId: ADMIN, runnerToken } });
    return { environment, stack, runnerToken, business: SOURCE.business, call: panelClient({ url: stack.address, token: runnerToken }), async stop() { await stack.stop(); destroy(environment); } };
  } catch (error) { destroy(environment); throw error; }
}

if (import.meta.filename === process.argv[1]) {
  const key = process.argv.includes('--run') ? testKey() : null;
  if (key) realModel({ key, maxUsd: 1, maxCalls: 1 }); // Refuses a wrong setting before anything starts.
  const running = await startPanel();
  let open = true;
  const close = async () => { if (!open) return; open = false; await running.stop(); process.exit(); };
  process.on('SIGINT', close).on('SIGTERM', close);
  if (process.env.ATEST_PANEL_COOKIE_FILE) writeFileSync(process.env.ATEST_PANEL_COOKIE_FILE, running.stack.cookie, { mode: 0o600 });
  console.log(`Paneli i provës: ${running.stack.address}/admin/intelligence-lab/business?business=${running.business}`);
  while (open) {
    if (key) await takeOne(running.call, { key, commit: 'prove' }).catch(error => console.error(error.message));
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
}
