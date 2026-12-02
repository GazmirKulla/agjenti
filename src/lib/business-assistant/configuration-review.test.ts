import {beforeEach,expect,it,vi} from "vitest";
const create=vi.hoisted(()=>vi.fn());
const events=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/tracking/events",()=>({recordCapabilityEvents:events}));
vi.mock("openai",()=>({default:class {responses={create};}}));
import {ConfigurationClarification,reviewConfigurationRequest} from "./configuration-review";
const steps=[{key:"knowledge.save",input:{title:"Hours",body:"Weekdays",is_active:true}}];
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv("OPENAI_API_KEY","synthetic");});
it("binds each authorized step to exact current-request evidence",async()=>{
 create.mockResolvedValue({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"Cilat produkte ofron?",steps:[{step:0,quote:"Configure replies",withinRequest:true,factsGrounded:true}]})});
 expect(await reviewConfigurationRequest("b","Configure replies",[],steps,{})).toMatchObject({request:"Configure replies",evidence:[{step:0,quote:"Configure replies"}],remainingQuestion:"Cilat produkte ofron?"});
});
it.each([
 {step:0,quote:"Old approval",withinRequest:true,factsGrounded:true},
 {step:0,quote:"Configure replies",withinRequest:false,factsGrounded:true},
 {step:0,quote:"Configure replies",withinRequest:true,factsGrounded:false},
])("asks for clarification on ungrounded or denied authoring evidence",async observation=>{
 create.mockResolvedValue({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[observation]})});
 await expect(reviewConfigurationRequest("b","Configure replies",[{role:"user",content:"Old approval"}],steps,{})).rejects.toBeInstanceOf(ConfigurationClarification);
});
it("passes the review's own question on as a clarification",async()=>{
 create.mockResolvedValue({ status: "completed", output_text:JSON.stringify({question:"Which hours?",remainingQuestion:"",steps:[{step:0,quote:"Configure replies",withinRequest:true,factsGrounded:true}]})});
 await expect(reviewConfigurationRequest("b","Configure replies",[],steps,{})).rejects.toEqual(new ConfigurationClarification("Which hours?"));
});
it("treats mismatched step references as invalid output, not as a question",async()=>{
 create.mockResolvedValue({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[{step:5,quote:"Configure replies",withinRequest:true,factsGrounded:true}]})});
 const error=await reviewConfigurationRequest("b","Configure replies",[],steps,{}).catch(e=>e);
 expect(error).not.toBeInstanceOf(ConfigurationClarification);expect(error.message).toBe("Verifikimi i konfigurimit nuk përfundoi.");
});
it("does not fall back to interpreting phrases when the model fails",async()=>{
 create.mockRejectedValue(Error("provider unavailable"));
 const error=await reviewConfigurationRequest("b","Po aktivizoji",[],steps,{}).catch(e=>e);
 expect(error).not.toBeInstanceOf(ConfigurationClarification);
});
it("gives each step its index, so the evidence refers to it without the model counting",async()=>{
 create.mockResolvedValue({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[{step:0,quote:"Configure replies",withinRequest:true,factsGrounded:true}]})});
 await reviewConfigurationRequest("b","Configure replies",[],steps,{});
 expect(JSON.parse(create.mock.calls[0][0].input).steps).toEqual([{index:0,definition:steps[0]}]);
});
const recorded=()=>events.mock.calls.flatMap(([e])=>e).map(({capability,point,reason,businessId})=>({capability,point,reason,businessId}));
it("records each review outcome for Shëndeti i Agjentit, invalid output as a failure rather than a refusal",async()=>{
 const grounded={step:0,quote:"Configure replies",withinRequest:true,factsGrounded:true};
 create.mockResolvedValueOnce({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[grounded]})})
  .mockResolvedValueOnce({ status: "completed", output_text:JSON.stringify({question:"Which hours?",remainingQuestion:"",steps:[grounded]})})
  .mockResolvedValueOnce({ status: "completed", output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[{...grounded,step:1}]})})
  .mockResolvedValueOnce({ status: "completed", output_text:"not json"})
  .mockRejectedValueOnce(Object.assign(Error("rate limited"),{status:429}));
 for(let i=0;i<5;i++) await reviewConfigurationRequest("b","Configure replies",[],steps,{}).catch(()=>undefined);
 vi.stubEnv("OPENAI_API_KEY","");
 const missing=await reviewConfigurationRequest("b","Configure replies",[],steps,{}).catch(e=>e);
 expect(missing.message).toBe("Kërkesa nuk u verifikua. Nuk u ndryshua konfigurimi.");
 expect(recorded()).toEqual([
  {capability:"assistant.configuration_review",point:"passed",reason:undefined,businessId:"b"},
  {capability:"assistant.configuration_review",point:"clarified",reason:undefined,businessId:"b"},
  {capability:"assistant.configuration_review",point:"failed",reason:"invalid_review",businessId:"b"},
  {capability:"assistant.configuration_review",point:"failed",reason:"invalid_review",businessId:"b"},
  {capability:"assistant.configuration_review",point:"failed",reason:"provider_429",businessId:"b"},
  {capability:"assistant.configuration_review",point:"failed",reason:"model_unavailable",businessId:"b"},
 ]);
});
it("does not read a cut-off review: its steps are not authorised and the failure has its own code",async()=>{
 create.mockResolvedValue({status:"incomplete",output_text:JSON.stringify({question:"",remainingQuestion:"",steps:[{step:0,quote:"Configure replies",withinRequest:true,factsGrounded:true}]})});
 const error=await reviewConfigurationRequest("b","Configure replies",[],steps,{}).catch(e=>e);
 expect(error).not.toBeInstanceOf(ConfigurationClarification);expect(error.failure).toBe("incomplete_review");
});
