import { redirect } from "next/navigation";

/** Knowledge lives in Mëso Agjentin → Çfarë di Agjenti, where each entry opens in a modal; older links land there. */
export default async function Page({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ entry?: string }> }) {
  const { slug } = await params;
  const { entry } = await searchParams;
  const id = entry && /^[0-9a-f-]{36}$/i.test(entry) ? entry : null;
  redirect(`/b/${encodeURIComponent(slug)}/agents/learn${id ? `?njohuri=${id}` : ""}`);
}
