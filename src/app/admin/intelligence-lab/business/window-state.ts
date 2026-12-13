import type { Group } from "@/lib/agent-testing/scenarios";
import type { LiveConversation, Sameness, TestResult, TestRun } from "@/lib/agent-testing/store";

export type TestView = { run: TestRun; titles: Record<string, string>; groups: Record<string, Group>; results: TestResult[]; live: LiveConversation[]; same: Sameness };
/** What the window shows next: a test, texts to approve, or the choice of conversations. */
export type WindowState = { step: "test"; view: TestView } | { step: "approve"; snapshot: string; hash: string; texts: { at: string; text: string }[] }
  | { step: "choose"; scenarios: { id: string; title: string; about: string; group: Group }[]; last: string | null; same: Sameness; own: number; daily: number } | { step: "error"; code: string };
