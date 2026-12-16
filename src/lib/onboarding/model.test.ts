import { describe, expect, it } from "vitest";
import {
  activeQuestions,
  emptyAnswers,
  initialInstructions,
  isStarterInstructions,
  parseAnswers,
  recommendations,
  resumeWizardStep,
  wizardStepToStored,
  type Answers,
} from "./model";
import {
  allowedCapabilities,
  allowedOfferings,
  allowedUseCases,
  normalizeConditionalAnswers,
} from "./rules";
export const completeAnswers: Answers = {
  name: "Zana",
  businessType: "personalized",
  useCases: ["sales", "collection"],
  selectedUseCases: ["sales", "collection"],
  productCount: "11-50",
  productType: "photo",
  offeringTypes: ["photo", "text"],
  aiMode: "recommend_products",
  agentCapabilities: [
    "recommend_products",
    "collect_order_details",
    "follow_workflow",
  ],
  messageVolume: "2000+",
  teamSize: "2-5",
  businessProfile: null,
};
describe("onboarding answers", () => {
  it("accepts a single product and preserves the existing quantity range", () => {
    expect(parseAnswers({ ...completeAnswers, productCount: "1" }, true).productCount).toBe("1");
    expect(parseAnswers({ ...completeAnswers, productCount: "1-10" }, true).productCount).toBe("1-10");
    const serviceQuestion = activeQuestions(["productCount"], {
      ...completeAnswers,
      offeringTypes: ["services"],
    })[0];
    expect(serviceQuestion.options.find(([id]) => id === "1")?.[1]).toBe("Një shërbim");
  });
  it("allows incomplete drafts but rejects incomplete completion", () => {
    expect(parseAnswers(emptyAnswers)).toMatchObject({
      ...emptyAnswers,
      businessProfile: expect.objectContaining({
        businessType: "other",
        offeringTypes: [],
      }),
    });
    expect(() => parseAnswers(emptyAnswers, true)).toThrow();
  });
  it("validates every categorical answer", () => {
    for (const key of [
      "businessType",
      "productCount",
      "messageVolume",
      "teamSize",
    ]) {
      expect(() =>
        parseAnswers({ ...completeAnswers, [key]: "forged" }, true),
      ).toThrow();
    }
    expect(() =>
      parseAnswers({ ...completeAnswers, offeringTypes: ["forged"] }, true),
    ).toThrow();
    expect(() =>
      parseAnswers({ ...completeAnswers, agentCapabilities: ["forged"] }, true),
    ).toThrow();
  });
  it("rejects invalid use cases and oversized business names", () => {
    expect(() =>
      parseAnswers(
        { ...completeAnswers, useCases: ["products-only-invalid"] },
        true,
      ),
    ).toThrow();
    expect(() =>
      parseAnswers({ ...completeAnswers, name: "x".repeat(101) }, true),
    ).toThrow();
  });
  it("drops injected identity, roles, automation and tenant fields", () => {
    expect(
      parseAnswers(
        {
          ...completeAnswers,
          user_id: "other",
          business_id: "other",
          role: "admin",
          auto_reply: true,
        },
        true,
      ),
    ).toMatchObject({
      ...completeAnswers,
      agentCapabilities: expect.arrayContaining(["recommend_products", "collect_order_details", "follow_workflow"]),
      aiMode: expect.any(String),
      businessProfile: expect.any(Object),
    });
  });
  it("normalizes whitespace and duplicate choices", () => {
    expect(
      parseAnswers(
        { ...completeAnswers, name: " Zana ", useCases: ["sales", "sales"] },
        true,
      ),
    ).toMatchObject({
      name: "Zana",
      businessType: "personalized",
      offeringTypes: ["photo", "text"],
      productType: "photo",
      useCases: ["sales"],
      selectedUseCases: ["sales"],
      agentCapabilities: expect.arrayContaining(["recommend_products"]),
      businessProfile: expect.any(Object),
    });
  });
  it("skips disabled questionnaire steps on completion", () => {
    expect(
      parseAnswers(
        { ...emptyAnswers, name: "Zana", businessType: "fashion" },
        true,
        ["businessType"],
      ),
    ).toMatchObject({ name: "Zana", businessType: "fashion" });
    expect(() =>
      parseAnswers(
        { ...emptyAnswers, name: "Zana", businessType: "fashion" },
        true,
        ["businessType", "productType"],
      ),
    ).toThrow(/ofert/);
  });
  it("maps resume progress across disabled steps", () => {
    const active = activeQuestions(["businessType", "aiMode", "teamSize"], {
      ...emptyAnswers,
      businessType: "ecommerce",
      offeringTypes: ["variants"],
      useCases: ["sales"],
    });
    expect(resumeWizardStep(0, active)).toBe(0);
    expect(resumeWizardStep(1, active)).toBe(1);
    expect(resumeWizardStep(4, active)).toBe(1);
    expect(resumeWizardStep(5, active)).toBe(1);
    expect(wizardStepToStored(1, active)).toBe(1);
  });
  it("allows any offering in a category and removes product actions for explicit service-only offers", () => {
    expect(allowedOfferings("services").map(([value]) => value)).toEqual([
      "standard",
      "variants",
      "personalized",
      "photo",
      "text",
      "services",
      "mixed",
    ]);
    expect(allowedOfferings("electronics").map(([value]) => value)).toContain("mixed");
    const cases = allowedUseCases("services", ["services"]).map(
      ([value]) => value,
    );
    expect(cases).toContain("booking");
    expect(cases).toContain("customers");
    expect(cases).not.toContain("recommendations");
    expect(cases).not.toContain("orders");
    const capabilities = allowedCapabilities(
      "services",
      ["services"],
      ["support", "booking"],
    ).map(([value]) => value);
    expect(capabilities).toContain("answer_questions");
    expect(capabilities).toContain("handle_bookings");
    expect(capabilities).not.toContain("recommend_products");
  });
  it("clears downstream selections when the offering changes", () => {
    const changed = normalizeConditionalAnswers({
      ...emptyAnswers,
      businessType: "services",
      offeringTypes: ["services"],
      useCases: ["booking", "recommendations"],
      agentCapabilities: ["handle_bookings", "recommend_products"],
    });
    expect(changed.useCases).toEqual(["booking"]);
    expect(changed.agentCapabilities).toEqual(["handle_bookings"]);
  });
  it("keeps service-only and mixed offerings mutually exclusive", () => {
    const changed = normalizeConditionalAnswers({
      ...emptyAnswers,
      businessType: "services",
      offeringTypes: ["services", "mixed"],
      useCases: ["booking", "orders"],
      agentCapabilities: ["handle_bookings", "collect_order_details"],
    });
    expect(changed.offeringTypes).toEqual(["mixed"]);
    expect(changed.useCases).toEqual(["booking", "orders"]);
  });
  it("stores a unified business profile with recommendations", () => {
    const parsed = parseAnswers(completeAnswers, true);
    expect(parsed.businessProfile).toMatchObject({
      businessType: "personalized",
      offeringTypes: ["photo", "text"],
      selectedUseCases: ["sales", "collection"],
      agentCapabilities: parsed.agentCapabilities,
      recommendedConfiguration: {
        workflow: "personalized-order",
        checklist: expect.arrayContaining(["Shto Instagram-in dhe website-in që Agjenti të mësojë", "Lidh Instagram-in për bisedat"]),
      },
    });
  });
  it("writes only what the owner said, never what a setting or a platform rule already decides", () => {
    const result = initialInstructions(parseAnswers({ ...completeAnswers, details: { ...completeAnswers.details,
      customerProcess: "Klienti zgjedh modelin dhe dërgon foton.", handoffRules: "Ankesat për dërgesën i merr Ana." } }));
    // The process and the description are Knowledge (profile topics); only the handoff wish is an instruction.
    expect(result).toBe("Kur ia kalon bisedën stafit: Ankesat për dërgesën i merr Ana.");
    // Test data: the lines the old template added. Tone and language are communication settings, missing information and
    // staff are behaviour settings, capabilities come from the modules, and never inventing is a platform rule.
    for (const repeated of ["ton miqësor", "Mos shpik", "kërko ndihmën e stafit", "Aftësitë e kërkuara", "Qëllimet e Agjentit", "nuk konfirmon kryerjen"])
      expect(result).not.toContain(repeated);
  });
  it("is empty when the owner said nothing about handing over", () => {
    expect(initialInstructions(parseAnswers({ ...completeAnswers, details: { ...completeAnswers.details, handoffRules: "" } }))).toBe("");
  });
  it("recognises the empty and the earlier generated starter text, never instructions the owner wrote", () => {
    expect(isStarterInstructions("", "Zana")).toBe(true);
    expect(isStarterInstructions("Je pjesë e ekipit të biznesit Zana dhe flet në emër të tij. Përgjigju në gjuhën e klientit me ton miqësor dhe profesional. Përdor vetëm katalogun dhe njohuritë e biznesit. Mos shpik çmime, stok ose politika. Kur mungon informacioni, kërko ndihmën e stafit.", "Zana")).toBe(true);
    expect(isStarterInstructions("Nuk shesim online.", "Zana")).toBe(false);
  });
  it("uses inventory size, offering, automation and volume for advice independently of team size", () => {
    const small = recommendations({
      ...completeAnswers,
      productCount: "0",
      productType: "services",
      offeringTypes: ["services"],
      businessType: "services",
      useCases: ["support", "booking"],
      agentCapabilities: ["handoff"],
      messageVolume: "under100",
      teamSize: "solo",
    });
    const large = recommendations({ ...completeAnswers, productCount: "200+" });
    expect(small).toHaveLength(4);
    expect(large).toHaveLength(4);
    for (let i = 0; i < 4; i++) expect(small[i]).not.toEqual(large[i]);
    expect(small[2]).toContain("stafit");
    expect(recommendations({ ...completeAnswers, teamSize: "solo" })).toEqual(
      recommendations({ ...completeAnswers, teamSize: "20+" }),
    );
  });
});
