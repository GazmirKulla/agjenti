import type { LiveConversation, TestResult, TestRun } from "@/lib/agent-testing/store";

export type TestView = { run: TestRun; titles: Record<string, string>; results: TestResult[]; live: LiveConversation[] };
/** What the window shows next: a test, texts to approve, or the choice of conversations. */
export type WindowState = { step: "test"; view: TestView } | { step: "approve"; snapshot: string; hash: string; texts: { at: string; text: string }[] }
  | { step: "choose"; scenarios: { id: string; title: string }[]; last: string | null; own: number; daily: number } | { step: "error"; code: string };
