import { expect, it, vi } from "vitest";
const m=vi.hoisted(()=>({titleOpMissing:false,revision:1,titleGenerated:undefined as boolean | undefined,failFinish:false,rejectOutcome:false,title:vi.fn(),write:vi.fn(),events:vi.fn()}));
vi.mock("@/lib/conversations/semantic-title",()=>({semanticConversationTitle:m.title}));
vi.mock("@/lib/business-assistant/service",()=>({openTicket:vi.fn(),loadSelectedContext:vi.fn()}));
vi.mock("@/lib/tracking/events",()=>({recordCapabilityEvents:m.events}));
vi.mock("@/lib/supabase/service",()=>({createServiceSupabase:()=>({from:()=>{const q={select:()=>q,eq:()=>q,limit:async()=>({data:[],error:null}),maybeSingle:async()=>({data:{title_generated:m.titleGenerated??true},error:null})};return q;},rpc:async(_name:string,args:{p_operation:string;p_payload:{title?:string}})=>{
 m.write(args);if(args.p_operation==="title"&&m.titleOpMissing)return {data:null,error:{message:"migo_invalid"}};if(args.p_operation==="finish"&&m.failFinish)throw new TypeError("network dropped");if(args.p_operation==="fail"&&m.rejectOutcome&&(args.p_payload as {outcome?: unknown}).outcome)return {data:null,error:{code:"23514",message:"assistant_messages_check"}};if(args.p_operation==="finish")m.revision=2;return {data:{revision:m.revision,title:args.p_payload.title},error:null};
}})}));
vi.mock("@/lib/supabase/server",()=>({createServerSupabase:async()=>({from:(table:string)=>{
 const result=()=>({error:null,data:table==="assistant_conversations"?{revision:m.revision,plan_revision:4,title_generated:m.titleGenerated}:table==="assistant_messages"?[]:{revision:4,snapshot:{version:1,request:"Change product",preview:{title:"Pending review",fields:[]}},preferences:{}}});
 const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>result(),then:(resolve:(v:unknown)=>void)=>Promise.resolve(result()).then(resolve)};return q;
}})}));
import { persistedTurn } from "./persistence";
it("stores chart blocks and records their outcome only after saving, without changing the pending plan",async()=>{
 const chart={type:"chart" as const,version:1 as const,chart:{title:"Orders",kind:"line" as const,categories:[{key:"2026-11-25",label:"25.11"}],series:[{key:"orders",label:"Orders",values:[2]}]}};
 await persistedTurn({businessId:"b",userId:"u",modules:["reports","orders"],catalogSource:"internal"},
 {conversationId:"00000000-0000-4000-8000-000000000001",requestId:"00000000-0000-4000-8000-000000000002",revision:1},
 {mode:"plan",content:"Orders chart"},async()=>({reportChart:true,message:"2 orders",blocks:[chart]}));
 const finish=m.write.mock.calls.find(([args])=>args.p_operation==="finish")![0];
 expect(finish.p_payload.blocks).toEqual([chart]);expect(finish.p_payload).not.toHaveProperty("snapshot");expect(finish.p_payload).not.toHaveProperty("preferences");
 expect(m.events).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({capability:"assistant.report_chart",point:"stored"})]));
 expect(m.write.mock.invocationCallOrder.at(-1)).toBeLessThan(m.events.mock.invocationCallOrder[0]);
});

it("stores the reply without waiting for the title, then the title with its own operation (no revision bump)", async () => {
 m.write.mockClear();m.events.mockClear();m.revision=1;m.titleGenerated=false;
 let release!:(title:string)=>void;
 m.title.mockReturnValue(new Promise<string>(resolve=>{release=resolve;}));
 const reply=await persistedTurn({businessId:"b",userId:"u",modules:["knowledge"],catalogSource:"internal"},
 {conversationId:"00000000-0000-4000-8000-000000000001",requestId:"00000000-0000-4000-8000-000000000002",revision:1},
 {mode:"plan",content:"Po për dërgesat jashtë?"},async()=>({message:"Të sqarojmë tarifat e transportit."}));
 // Critical path: the turn returned while the title is still being generated, and the reply was stored without it.
 expect(reply).toMatchObject({message:"Të sqarojmë tarifat e transportit."});
 const finish=m.write.mock.calls.find(([args])=>args.p_operation==="finish")![0];
 expect(finish.p_payload).not.toHaveProperty("title");
 expect(m.write.mock.calls.some(([args])=>args.p_operation==="title")).toBe(false);
 expect(m.title).toHaveBeenCalledWith("b",expect.arrayContaining([{role:"user",content:"Po për dërgesat jashtë?"},{role:"assistant",content:"Të sqarojmë tarifat e transportit."}]),"00000000-0000-4000-8000-000000000001");
 release("Transporti jashtë qytetit");
 await vi.waitFor(()=>expect(m.events).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({capability:"assistant.conversation_title",point:"stored"})])));
 const title=m.write.mock.calls.find(([args])=>args.p_operation==="title")![0];
 expect(title).toMatchObject({p_operation:"title",p_revision:null,p_request:"00000000-0000-4000-8000-000000000002",p_payload:{title:"Transporti jashtë qytetit"}});
 expect(m.write.mock.calls.findIndex(([args])=>args.p_operation==="finish")).toBeLessThan(m.write.mock.calls.findIndex(([args])=>args.p_operation==="title"));
 m.titleGenerated=undefined;
});

it("before the title migration: the first title is lost and recorded, then titles go with finish again (no title paid for and lost on every turn)", async () => {
 m.write.mockClear();m.events.mockClear();m.revision=1;m.titleGenerated=false;m.titleOpMissing=true;m.title.mockResolvedValue("Dërgesat");
 const turn=(request:string)=>persistedTurn({businessId:"b",userId:"u",modules:["knowledge"],catalogSource:"internal"},
  {conversationId:"00000000-0000-4000-8000-000000000009",requestId:request,revision:1},{mode:"plan",content:"Pyetje"},async()=>({message:"Përgjigje."}));
 await turn("00000000-0000-4000-8000-000000000010");
 await vi.waitFor(()=>expect(m.events).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({capability:"assistant.conversation_title",point:"failed",reason:"storage:no_title_operation"})])));
 m.write.mockClear();m.revision=1;
 await turn("00000000-0000-4000-8000-000000000011");
 const finish=m.write.mock.calls.find(([args])=>args.p_operation==="finish")![0];
 expect(finish.p_payload.title).toBe("Dërgesat");
 expect(m.write.mock.calls.some(([args])=>args.p_operation==="title")).toBe(false);
 m.titleOpMissing=false;m.titleGenerated=undefined;
});

it("stores the Assistant's clarifying question as its reply, not as an interrupted request", async () => {
 m.write.mockClear();m.revision=1;
 const result=await persistedTurn({businessId:"b",userId:"u",modules:["knowledge"],catalogSource:"internal"},
 {conversationId:"00000000-0000-4000-8000-000000000001",requestId:"00000000-0000-4000-8000-000000000003",revision:1},
 {mode:"plan",content:"Shto një njohuri"},async()=>({clarifying:true,message:"Si dëshiron ta titullosh këtë njohuri?"}));
 expect(m.write.mock.calls.map(([args])=>args.p_operation)).toEqual(["begin","finish"]);
 expect(m.write.mock.calls[1][0].p_payload.content).toBe("Si dëshiron ta titullosh këtë njohuri?");
 expect(result).toMatchObject({clarifying:true,message:"Si dëshiron ta titullosh këtë njohuri?"});
});

it("records why a request was interrupted, as a code from the kind of error, and still fails it", async () => {
 const { AssistantError } = await import("./model");
 const { PersistenceError } = await import("./persistence");
 const cases: [Error, string][] = [[new AssistantError("Kërkesë e pavlefshme."), "assistant_refusal"], [new PersistenceError("Biseda ndryshoi.", 409), "stale"],
  [Object.assign(Error("rate limited"), { status: 429 }), "request:provider_429"], [new TypeError("x is undefined"), "request:unexpected"]];
 vi.spyOn(console, "error").mockImplementation(() => undefined);
 for (const [error, reason] of cases) {
  m.write.mockClear(); m.events.mockClear(); m.revision = 1;
  await expect(persistedTurn({ businessId: "b", userId: "u", modules: [], catalogSource: "internal" },
   { conversationId: "00000000-0000-4000-8000-000000000001", requestId: "00000000-0000-4000-8000-000000000004", revision: 1 },
   { mode: "plan", content: "Kërkesë" }, async () => { throw error; })).rejects.toBe(error);
  expect(m.write.mock.calls.map(([args]) => args.p_operation)).toEqual(["begin", "fail"]);
  expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ businessId: "b", capability: "assistant.turn", point: "interrupted", reason, ref: "00000000-0000-4000-8000-000000000004" })]);
 }
});

it("tells a failed turn that only read (safe to ask again) from one that may have changed something", async () => {
 const { markPossibleEffect } = await import("@/lib/tracking/assistant-request");
 vi.spyOn(console, "error").mockImplementation(() => undefined);
 const fail = async (input: { readsUntilMarked?: boolean }, run: () => Promise<never>) => {
  m.write.mockClear(); m.events.mockClear(); m.revision = 1;
  await expect(persistedTurn({ businessId: "b", userId: "u", modules: [], catalogSource: "internal" },
   { conversationId: "00000000-0000-4000-8000-000000000001", requestId: "00000000-0000-4000-8000-000000000005", revision: 1 },
   { mode: "plan", content: "Sa porosi kam?", ...input }, run)).rejects.toThrow();
  const failed = m.write.mock.calls.find(([args]) => args.p_operation === "fail")![0].p_payload;
  return { outcome: failed.outcome, point: m.events.mock.calls.at(-1)![0][0].point };
 };
 const broken = async () => { throw new TypeError("x is undefined"); };
 expect(await fail({ readsUntilMarked: true }, broken)).toEqual({ outcome: { status: "read_failed" }, point: "read_failed" });
 // A step that could change data was reached: the outcome is uncertain.
 expect(await fail({ readsUntilMarked: true }, async () => { markPossibleEffect(); return broken(); })).toEqual({ outcome: undefined, point: "interrupted" });
 // A turn that does not declare itself read-only (confirming, booking, onboarding) is always uncertain.
 expect(await fail({}, broken)).toEqual({ outcome: undefined, point: "interrupted" });
 // Phase 4b: a confirmation the server knows changed nothing says so, as the code set where it was refused, never from its text.
 const { withOutcome } = await import("@/lib/actions/operations/outcome");
 expect((await fail({}, async () => { throw withOutcome(new Error("Revoked"), "failed"); })).outcome).toEqual({ status: "failed" });
 // A refusal while preparing (the server's own reason) is kept with it; an unknown error's text is never stored.
 const { OperationError } = await import("@/lib/actions/operations/error");
 await fail({}, async () => { throw withOutcome(new OperationError("Ky katalog menaxhohet nga burimi i jashtëm.", "check_failed"), "failed"); });
 expect(m.write.mock.calls.find(([args]) => args.p_operation === "fail")![0].p_payload.content).toBe("Ndryshimi nuk u zbatua: asgjë nuk ndryshoi. Ky katalog menaxhohet nga burimi i jashtëm.");
 await fail({}, async () => { throw withOutcome(new TypeError("secret internals"), "failed"); });
 expect(m.write.mock.calls.find(([args]) => args.p_operation === "fail")![0].p_payload.content).toBe("Ndryshimi nuk u zbatua: asgjë nuk ndryshoi.");
 // Production refuses an outcome on an interrupted message (a check on assistant_messages): the turn is still closed, with its text.
 m.rejectOutcome = true;
 await fail({}, async () => { throw withOutcome(new OperationError("Ky katalog menaxhohet nga burimi i jashtëm.", "check_failed"), "failed"); });
 const writes = m.write.mock.calls.filter(([args]) => args.p_operation === "fail").map(([args]) => args.p_payload);
 expect(writes).toEqual([expect.objectContaining({ outcome: { status: "failed" } }), { content: "Ndryshimi nuk u zbatua: asgjë nuk ndryshoi. Ky katalog menaxhohet nga burimi i jashtëm." }]);
 m.rejectOutcome = false;
 expect((await fail({}, async () => { throw withOutcome(new Error("x"), "expired"); })).outcome).toEqual({ status: "expired" });
 expect((await fail({}, async () => { throw withOutcome(new Error("Ndryshimi nuk u zbatua: asgjë nuk ndryshoi"), "uncertain"); })).outcome).toBeUndefined();
});

it("names the step of an interruption the code did not expect: the step that threw, or storing the reply", async () => {
 const { atStage } = await import("./failure-stage");
 vi.spyOn(console, "error").mockImplementation(() => undefined);
 const turn = (run: () => Promise<{ message: string }>) => persistedTurn({ businessId: "b", userId: "u", modules: [], catalogSource: "internal" },
  { conversationId: "00000000-0000-4000-8000-000000000001", requestId: "00000000-0000-4000-8000-000000000005", revision: 1 }, { mode: "plan", content: "Kërkesë" }, run);
 m.events.mockClear(); m.revision = 1;
 // The innermost step names it, even when outer steps wrap it.
 await expect(turn(() => atStage("planner", () => atStage("search", async () => { throw new TypeError("rows is undefined"); })))).rejects.toThrow("rows is undefined");
 expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ capability: "assistant.turn", point: "interrupted", reason: "search:unexpected" })]);
 m.events.mockClear(); m.revision = 1; m.failFinish = true;
 await expect(turn(async () => ({ message: "Përgjigje" }))).rejects.toThrow("network dropped");
 m.failFinish = false;
 expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ capability: "assistant.turn", point: "interrupted", reason: "storage:unexpected" })]);
});
