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
  HomeAttention: ({slug, href}: {slug:string; href:string}) => "Për t’u ndjekur " + slug + " " + href,
}));

it("shows on Kreu only a line to the follow-ups on Aktiviteti", async () => {
  const page = await Home({params:Promise.resolve({slug:"alias"}),searchParams:Promise.resolve({})});
  expect(renderToStaticMarkup(page)).toContain("Për t’u ndjekur canonical /b/canonical/activity");
});

it("leaves the line out when the business has no Aktiviteti", async () => {
  profile.enabledModules = ["orders"];
  const page = await Home({params:Promise.resolve({slug:"alias"}),searchParams:Promise.resolve({})});
  expect(renderToStaticMarkup(page)).not.toContain("Për t’u ndjekur");
  profile.enabledModules = ["inbox"];
});
