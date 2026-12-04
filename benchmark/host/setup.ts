/**
 * The benchmark host: the only place where the platform's I/O edges are swapped for the scenario's world.
 * - The Supabase SDK's createClient returns the in-memory world client (behind the real isolation guard).
 * - The app's OpenAI client sends through the benchmark transport (replayed or live, measured, never metered).
 * Everything between those edges is production code. Loaded only by benchmark/vitest.config.ts.
 */
import { vi } from "vitest";

export const realOpenAIKey = process.env.OPENAI_API_KEY?.trim() || null;
// Code that refuses to call a model without a key still runs in replay; the transport never sends this one.
if (!realOpenAIKey) process.env.OPENAI_API_KEY = "aib-replay-only";
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://benchmark.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "benchmark-world";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "benchmark-world";

vi.mock("@supabase/supabase-js", async original => {
  const actual = await original<typeof import("@supabase/supabase-js")>();
  const { worldClient } = await import("./world");
  return { ...actual, createClient: () => worldClient() };
});

vi.mock("@/lib/ai/openai", async () => {
  const { default: OpenAI } = await import("openai");
  const { benchmarkFetch } = await import("./transport");
  return { default: class BenchmarkOpenAI extends OpenAI {
    constructor(options?: ConstructorParameters<typeof OpenAI>[0]) { super({ ...options, fetch: benchmarkFetch }); }
  } };
});
// Import sources are sealed with this key inside the run only; a real key is never needed or read.
process.env.TOKEN_ENCRYPTION_KEY = "aib-benchmark-token-key";
