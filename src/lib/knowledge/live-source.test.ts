import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn(), record: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/ai/openai", () => ({ default: class { responses = { create: m.create }; } }));
vi.mock("@/lib/ai/usage", () => ({ withAiUsage: (_business: string, work: () => unknown) => work() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
vi.mock("@/lib/business-assistant/public-page", () => ({ readPublicMaterial: m.read }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem: m.record, stepFailure: (_c: string, step: string) => `${step}:unexpected` }));
import { findLiveSource, parseLiveSource, refreshLiveSources, verifyLiveValue } from "./live-source";
import { readablePageText } from "@/lib/products/page-extract";

const rates = `<html><head><title>BSH</title><script>var x="Euro | EUR | 1.00"</script></head><body><p>Përditesimi i fundit: 27.11.2026 12:25:50</p>
<table><tr><th>Monedha</th><th>Kodi</th><th>Kursi</th></tr><tr><td>Dollari amerikan</td><td>USD</td><td>77.41</td></tr><tr><td>Euro</td><td>EUR</td><td>89.76</td></tr></table></body></html>`;
beforeEach(() => { vi.clearAllMocks(); });

it("keeps a table row with its label on one line and drops scripts", () => {
  const text = readablePageText(rates);
  expect(text).toContain("Euro | EUR | 89.76");
  expect(text).toContain("Dollari amerikan | USD | 77.41");
  expect(text).not.toContain("1.00");
});

it("accepts only a public page, a purpose and one of the offered ages", () => {
  expect(parseLiveSource({ url: " https://www.bankofalbania.org/Tregjet/ ", purpose: " Kursi zyrtar EUR/ALL ", maxAgeMinutes: 360 }))
    .toEqual({ source: { url: "https://www.bankofalbania.org/Tregjet/", purpose: "Kursi zyrtar EUR/ALL", maxAgeMinutes: 360 } });
  for (const bad of [{ url: "javascript:alert(1)", purpose: "abc", maxAgeMinutes: 60 }, { url: "ftp://x.org/r", purpose: "abc", maxAgeMinutes: 60 },
    { url: "https://u:p@x.org", purpose: "abc", maxAgeMinutes: 60 }, { url: "https://x.org", purpose: "ab", maxAgeMinutes: 60 },
    { url: "https://x.org", purpose: "abc", maxAgeMinutes: 5 }, { url: "https://x.org", purpose: "abc", maxAgeMinutes: 60, headers: {} }, null])
    expect(parseLiveSource(bad)).toHaveProperty("error");
});

it("keeps a value only when its passage is in the page and the value is inside it", () => {
  const text = readablePageText(rates);
  expect(verifyLiveValue(text, { found: true, value: "89.76", evidence: "Euro | EUR | 89.76", date: "27.11.2026" }))
    .toEqual({ status: "found", value: "89.76", evidence: "Euro | EUR | 89.76", date: "27.11.2026" });
  // A value the page does not give, a passage that is not in it, or a date not on it.
  expect(verifyLiveValue(text, { found: true, value: "90.10", evidence: "Euro | EUR | 89.76", date: "" })).toEqual({ status: "unverified" });
  expect(verifyLiveValue(text, { found: true, value: "89.76", evidence: "Euro EUR 89.76 sot", date: "" })).toEqual({ status: "unverified" });
  expect(verifyLiveValue(text, { found: true, value: "89.76", evidence: "Euro | EUR | 89.76", date: "1.12.2026" })).toMatchObject({ status: "found", date: null });
  expect(verifyLiveValue(text, { found: false, value: "", evidence: "", date: "" })).toEqual({ status: "not_found" });
});

it("stores each due page as text, keeps the last good text when a read fails, and records every outcome", async () => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic");
  m.create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ found: true, value: "89.76", evidence: "Euro | EUR | 89.76", date: "27.11.2026" }) });
  m.rpc.mockImplementation(async (name: string) => name === "claim_live_source_reads"
    ? { data: [{ knowledge_entry_id: "k1", business_id: "b", url: "https://a.org/r", lease_token: "t1" }, { knowledge_entry_id: "k2", business_id: "b", url: "https://b.org/r", lease_token: "t2" }], error: null }
    : { data: null, error: null });
  m.read.mockImplementation(async (url: string) => url.startsWith("https://a.org") ? { url, body: rates, contentType: "text/html" } : { error: "Faqja nuk u lexua." });
  expect(await refreshLiveSources(5, "k1")).toEqual({ read: 1, failed: 1 });
  expect(m.rpc).toHaveBeenCalledWith("claim_live_source_reads", { p_limit: 5, p_entry: "k1" });
  const stores = m.rpc.mock.calls.filter(call => call[0] === "record_live_source_read").map(call => call[1]);
  expect(stores[0]).toMatchObject({ p_entry: "k1", p_token: "t1", p_ok: true, p_error: null, p_value: "89.76", p_evidence: "Euro EUR 89.76", p_date: "27.11.2026" });
  expect(stores[0].p_content).toContain("Euro | EUR | 89.76");
  expect(stores[1]).toMatchObject({ p_entry: "k2", p_ok: false, p_content: null, p_value: null, p_error: "unreadable" });
  expect(m.record).toHaveBeenCalledWith("system.live_source", "read", expect.objectContaining({ ref: "knowledge:k1" }));
  expect(m.record).toHaveBeenCalledWith("system.live_source", "failed", expect.objectContaining({ reason: "read:unreadable", ref: "knowledge:k2" }));
});

it("keeps the page the search chose only when it reads the value there, and tries another one when it does not", async () => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic");
  const reply = (value: unknown) => ({ status: "completed", output_text: JSON.stringify(value) });
  m.create
    .mockResolvedValueOnce(reply({ url: "https://news.example/euro-sot", publisher: "Lajme", why: "Artikull" }))
    .mockResolvedValueOnce(reply({ url: "https://www.bankofalbania.org/Tregjet/Kursi_zyrtar_i_kembimit/", publisher: "Banka e Shqipërisë", why: "Faqja zyrtare." }))
    .mockResolvedValueOnce(reply({ found: true, value: "89.76", evidence: "Euro | EUR | 89.76", date: "27.11.2026" }));
  m.read.mockImplementation(async (url: string) => url.includes("bankofalbania") ? { url, body: rates, contentType: "text/html" } : { error: "Faqja nuk u lexua." });
  const result = await findLiveSource("b", "kursi zyrtar i euros te Banka e Shqipërisë", 360);
  expect(result).toEqual({ found: { source: { url: "https://www.bankofalbania.org/Tregjet/Kursi_zyrtar_i_kembimit/", purpose: "kursi zyrtar i euros te Banka e Shqipërisë", maxAgeMinutes: 360, publisher: "Banka e Shqipërisë" },
    why: "Faqja zyrtare.", value: "89.76", evidence: "Euro | EUR | 89.76", date: "27.11.2026" } });
  // The second search was told which page had failed.
  expect(JSON.parse(m.create.mock.calls[1][0].input).avoid).toEqual(["https://news.example/euro-sot"]);
  expect(m.create.mock.calls[0][0].tools).toEqual([{ type: "web_search" }]);
});

it("says nothing was found rather than keep a page that is private, unreadable or without the value", async () => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic");
  const reply = (value: unknown) => ({ status: "completed", output_text: JSON.stringify(value) });
  m.create.mockResolvedValueOnce(reply({ url: "file:///etc/passwd", publisher: "x", why: "x" }))
    .mockResolvedValueOnce(reply({ url: "https://a.example/r", publisher: "A", why: "x" }))
    .mockResolvedValueOnce(reply({ url: "https://b.example/r", publisher: "B", why: "x" }));
  m.read.mockResolvedValue({ error: "Faqja nuk u lexua." });
  expect(await findLiveSource("b", "kursi i euros te Iliria Exchange", 360)).toEqual({ error: "not_found" });
  expect(m.record).toHaveBeenCalledWith("system.live_source", "not_found", expect.objectContaining({ businessId: "b" }));
});

it("counts a page without the verified value as a failed read, so the last good value stays", async () => {
  vi.stubEnv("OPENAI_API_KEY", "synthetic");
  m.create.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ found: true, value: "91.00", evidence: "Euro | EUR | 91.00", date: "" }) });
  m.rpc.mockImplementation(async (name: string) => name === "claim_live_source_reads"
    ? { data: [{ knowledge_entry_id: "k1", business_id: "b", url: "https://a.org/r", purpose: "Kursi EUR", lease_token: "t1" }], error: null } : { data: null, error: null });
  m.read.mockResolvedValue({ url: "https://a.org/r", body: rates, contentType: "text/html" });
  expect(await refreshLiveSources(1)).toEqual({ read: 0, failed: 1 });
  expect(m.rpc.mock.calls.find(call => call[0] === "record_live_source_read")![1]).toMatchObject({ p_ok: false, p_content: null, p_value: null, p_error: "value_unverified" });
});
