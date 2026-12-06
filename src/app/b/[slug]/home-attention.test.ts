import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Home from "./page";

vi.mock("@/lib/tenant/access", () => ({
  getSessionUser: async () => ({id:"owner"}),
  requireBusinessAccess: async () => ({business:{id:"tenant",slug:"canonical",name:"Shop"}}),
}));
const profile = vi.hoisted(() => ({ enabledModules: ["inbox"] as string[] }));
vi.mock("@/lib/dashboard/profile/service", () => ({loadDashboardProfile: async () => profile}));
vi.mock("@/lib/home/summary", () => ({loadHomeModules: async () => ({messages:null,cards:[],others:[]})}));
vi.mock("@/components/learn/home-waiting", () => ({HomeWaiting: () => null}));
vi.mock("@/components/business-assistant/home-ask", () => ({
  HomeAsk: () => null,
}));

it("keeps the follow-ups off Kreu: they are on Aktiviteti", async () => {
  const page = await Home({params:Promise.resolve({slug:"alias"}),searchParams:Promise.resolve({})});
  expect(renderToStaticMarkup(page)).not.toContain("Për t’u ndjekur");
});
