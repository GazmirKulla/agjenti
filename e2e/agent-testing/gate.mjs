// The only way out of the tester on the server. The container that runs the application under test has no network
// beyond this process and holds no key; the two keys are here, and each is sent to its own address only.
import http from 'node:http';

const MAX_BODY = 4 * 1024 * 1024;
/** `openai` and `panel` are fixed when the process starts; a request chooses only between the three routes. */
export function gate({ openaiKey, runnerToken, panel = 'https://www.agjenti.app', openai = 'https://api.openai.com' }) {
  if (!runnerToken || runnerToken.length < 32) throw new Error('atest_runner_token_missing');
  // Without a model key the tester still answers the panel; a started test then ends with the provider's refusal.
  const routes = { '/v1/responses': [openai, openaiKey], '/v1/embeddings': [openai, openaiKey], '/api/agent-testing/runner': [panel, runnerToken] };
  return http.createServer(async (request, response) => {
    const answer = (status, text) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(text); };
    const route = request.method === 'POST' && Object.hasOwn(routes, request.url) ? routes[request.url] : null;
    if (!route) { request.resume(); return answer(request.url === '/health' ? 200 : 404, '{}'); }
    // Refused here with its own code: OpenAI's answer to an empty key reads like one to a wrong key.
    if (!route[1]) { request.resume(); return answer(401, '{"error":{"code":"key_missing"}}'); }
    try {
      const parts = []; let size = 0;
      for await (const part of request) { if ((size += part.length) > MAX_BODY) return answer(413, '{}'); parts.push(part); }
      const result = await fetch(new URL(request.url, route[0]), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(125_000), body: Buffer.concat(parts),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${route[1] ?? ''}` } });
      if (!result.ok) console.log(`${request.url}: ${result.status}`);
      answer(result.status, await result.text());
    } catch (error) { console.log(`${request.url}: ${error.name}`); if (!response.headersSent) answer(502, '{"error":{"code":"gate_unreachable"}}'); }
  });
}

if (import.meta.filename === process.argv[1]) {
  const { ATEST_OPENAI_KEY, AGENT_TEST_RUNNER_TOKEN, ATEST_PANEL_URL } = process.env;
  gate({ openaiKey: ATEST_OPENAI_KEY, runnerToken: AGENT_TEST_RUNNER_TOKEN, panel: ATEST_PANEL_URL || undefined }).listen(8080, () => console.log('Porta është gati.'));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit());
}
