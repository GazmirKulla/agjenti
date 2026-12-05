import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import Home from "./page";

vi.mock("@/lib/tenant/access", () => ({
  getSessionUser: async () => ({id:"owner"}),
  requireBusinessAccess: async () => ({business:{id:"tenant",slug:"canonical",name:"Shop"}}),
}));
vi.mock("@/lib/dashboard/profile/service", () => ({loadDashboardProfile: async () => ({})}));
vi.mock("@/lib/home/summary", () => ({loadHomeModules: async () => ({messages:null,cards:[],others:[]})}));
vi.mock("@/components/learn/home-waiting", () => ({HomeWaiting: () => null}));
vi.mock("@/components/business-assistant/home-ask", () => ({
  HomeAsk: () => null,
  HomeAttention: ({slug}: {slug:string}) => "Për t’u ndjekur " + slug,
}));

it("mounts the attention list for the resolved business on Kreu", async () => {
  const page = await Home({params:Promise.resolve({slug:"alias"}),searchParams:Promise.resolve({})});
  expect(renderToStaticMarkup(page)).toContain("Për t’u ndjekur canonical");
});
