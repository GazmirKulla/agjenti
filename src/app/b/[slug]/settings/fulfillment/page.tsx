import { redirect } from "next/navigation";

/** Delivery and payment now live in the orders' settings; older links (the app, the Assistant) keep working. */
export default async function FulfillmentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/b/${slug}/orders/settings#delivery`);
}
