// The way to the real model in a run. The application keeps no network and no real key: it calls the simulator's
// address, and the runner sends the request on, only to OpenAI, only within the run's money limit.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';

const prices = JSON.parse(readFileSync(path.join(root, 'src/lib/ai/prices.json'), 'utf8')).models;
const priceOf = model => prices[model] ?? prices[String(model).replace(/-\d{4}-\d{2}-\d{2}$/, '')];
// What a route may cost. Catalog search asks for embeddings, which have input only; their price is not in the
// application's list (0.02 per million, 2026-12-12, from third-party pages: not confirmed on OpenAI's own).
const routes = {
  '/v1/responses': payload => payload.max_output_tokens > 0 && priceOf(payload.model) && { price: priceOf(payload.model), limit: payload.max_output_tokens },
  '/v1/embeddings': payload => payload.model === 'text-embedding-3-small' && { price: { input: 0.02, cachedInput: 0.02, output: 0 }, limit: 0 },
};
export const KEY_FILE = path.join(root, '.env.atest');

/** A key made for testing, from its own file. The application's settings are never a source for it. */
export function testKey(file = KEY_FILE) {
  if (!existsSync(file)) throw new Error('atest_openai_key_missing');
  if (statSync(file).mode & 0o077) throw new Error('atest_openai_key_readable_by_others');
  const key = readFileSync(file, 'utf8').match(/^ATEST_OPENAI_KEY=(\S+)$/m)?.[1];
  if (!key) throw new Error('atest_openai_key_missing');
  return key;
}

/**
 * Every request is reserved at its ceiling before it is sent (each character counted as a token, the whole output
 * allowance) and settled to the measured cost. One without a known answer stays charged at the ceiling.
 * After the first refusal nothing more is sent: the rest of the run would not be the agent's normal behaviour.
 */
export function realModel({ key, maxUsd, maxCalls, upstream = 'https://api.openai.com' }) {
  if (!(maxUsd > 0 && maxUsd <= 5) || !(Number.isInteger(maxCalls) && maxCalls > 0)) throw new Error('atest_budget_invalid');
  const state = { usd: 0, calls: [], stopped: null };
  const stop = reason => { state.stopped ??= reason; return { status: 400, body: { error: { message: `atest_${state.stopped}` } } }; };
  return Object.assign(state, {
    async forward(route, payload) {
      if (state.stopped) return stop();
      if (!Object.hasOwn(routes, route)) return stop(`route_not_allowed:${route}`);
      const cost = routes[route](payload), text = JSON.stringify(payload);
      if (!cost) return stop(`unpriced:${payload.model}`);
      const { price, limit } = cost;
      const ceiling = (text.length * price.input + limit * price.output) / 1e6;
      if (state.usd + ceiling > maxUsd) return stop('budget_exhausted');
      if (state.calls.length >= maxCalls) return stop('call_limit');
      state.usd += ceiling;
      const call = { schema: payload.text?.format?.name ?? route.split('/').pop(), model: payload.model, usd: ceiling, ms: 0, status: null, output: null };
      state.calls.push(call);
      const started = Date.now();
      try {
        const response = await fetch(`${upstream}${route}`, { method: 'POST', body: text, redirect: 'error', signal: AbortSignal.timeout(120000),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` } });
        const body = await response.json();
        call.ms = Date.now() - started; call.status = response.status;
        const used = body.usage;
        // An error answer generated nothing; a success is charged as measured.
        const input = used?.input_tokens ?? used?.prompt_tokens, cached = used?.input_tokens_details?.cached_tokens ?? 0;
        const usd = !response.ok ? 0 : input >= 0 ? ((input - cached) * price.input + cached * price.cachedInput + (used.output_tokens ?? 0) * price.output) / 1e6 : ceiling;
        state.usd += usd - ceiling; call.usd = usd;
        call.output = body.output?.flatMap(item => item.content ?? []).map(part => part.text ?? '').join('') ?? null;
        // A used-up account and a momentary limit have the same status; the provider's code tells them apart.
        if (response.status === 401 || response.status === 403 || response.status === 429) stop(body.error?.code === 'key_missing' ? 'provider_key_missing' : ['insufficient_quota', 'credit_balance_exhausted'].includes(body.error?.code) ? 'provider_no_credit' : `provider_${response.status}`);
        // The provider's error text may repeat a part of the key, so only its code goes on.
        return response.ok ? { status: 200, body, usd } : { status: response.status, usd, body: { error: { code: body.error?.code ?? null, message: 'provider_error' } } };
      } catch { call.ms = Date.now() - started; call.status = 'no_answer'; return { status: 502, usd: ceiling, body: { error: { message: 'provider_unreachable' } } }; }
    },
  });
}

/** The judge's way to a model: through the same limit, with the system's own default unless another is named. */
export const judgeThrough = (model, name = 'gpt-5.6-luna') => async ({ name: schemaName, schema, instructions, input }) => {
  const answer = await model.forward('/v1/responses', { model: name, store: false, max_output_tokens: 3000, instructions, input, text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } } });
  return answer.status === 200 && answer.body.status === 'completed' ? answer.body.output.flatMap(item => item.content ?? []).map(part => part.text ?? '').join('') : null;
};
