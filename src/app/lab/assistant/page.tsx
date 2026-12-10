import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AssistantLab } from "./lab";

export const metadata: Metadata = { title: "Assistant lab (sintetike)", robots: { index: false, follow: false } };

/**
 * Isolated prototype of the Assistant panel on synthetic data: every request it makes is answered in the browser by a
 * labelled stub, so it reads no business, calls no model and writes nothing. A 404 in every production build.
 */
export default async function AssistantLabPage({ searchParams }: { searchParams: Promise<{ theme?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const theme = (await searchParams).theme === "dark" ? "dark" : "light";
  return <AssistantLab theme={theme} />;
}
