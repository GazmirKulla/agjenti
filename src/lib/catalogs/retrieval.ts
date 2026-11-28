import { prompt } from "@/lib/ai/prompts/files";
import type { TraceObserver } from "@/lib/conversations/trace";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import OpenAI from "@/lib/ai/openai";
import { modelFor } from "@/lib/agents/generate";
import { createServiceSupabase } from "@/lib/supabase/service";
import { EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, type Catalog } from "./model";
import type { BusinessGrounding } from "@/lib/agents/business-grounding";
import { selectSemanticCandidates } from "@/lib/conversations/understanding/selection";
import {
  rankCatalogs,
  readContext,
  routeIntent,
  questions,
  type Requirements,
  type Hit,
} from "./ranking";

/** Prompt text: prompts/katalogu/kerkesa-per-katalog-vazhdimi.md */
export const CATALOG_ROUTING_PROMPT = () => prompt("katalogu/kerkesa-per-katalog-vazhdimi");

/** Prompt text: prompts/katalogu/kerkesa-per-katalog.md */
export const CATALOG_REQUIREMENTS_PROMPT = (supported: unknown) => prompt("katalogu/kerkesa-per-katalog", { etiketat: JSON.stringify(supported) });

/** How many fused candidates of the chosen catalog the reranker reads. */
const RERANK_CANDIDATES = 20;

/** Sections that answer the request, most relevant first. The model reads the strongest fused candidates by
 * meaning (reranking); full-text similarity only brought candidates forward. If the reranker is unavailable,
 * embedding similarity alone qualifies sections, as before; lexical overlap never does. */
async function qualifySections(hits: Hit[], request: string, deadline: number | undefined, onTrace?: TraceObserver) {
  const bySemantic = () => hits.filter(s => s.semantic >= 0.55).sort((a, b) => b.semantic - a.semantic);
  const candidates = [...hits].sort((a, b) => (b.fused ?? 0) - (a.fused ?? 0) || b.semantic - a.semantic).slice(0, RERANK_CANDIDATES);
  if (!candidates.length) return [];
  const started = Date.now();
  try {
    const selected = await selectSemanticCandidates("relevance", candidates.map(s => ({
      title: [s.heading, s.context].filter(Boolean).join(" — "), body: s.body.slice(0, 1800),
    })), request, deadline);
    onTrace?.({ stage: "ai", label: "Catalog sections reranked", status: "success", data: {
      input: { candidates: candidates.length }, output: { selected: selected.map(({ index, score }) => ({ index, score })) }, durationMs: Date.now() - started,
    } });
    return selected.map(({ index }) => candidates[index]);
  } catch {
    onTrace?.({ stage: "ai", label: "Catalog reranking unavailable; embedding similarity used", status: "error", data: { durationMs: Date.now() - started } });
    return bySemantic();
  }
}

/** Read-only retrieval; the caller owns conversation persistence. No catalog creates products. */
export async function retrieveBusinessSources(
  businessId: string,
  message: string,
  rawContext: unknown,
  onTrace?: TraceObserver,
  onRead?: (result: BusinessGrounding["documents"]) => void,
  execution?: { semanticRouting: true; deadline: number; history: { role: "user" | "assistant"; content: string }[] },
) {
  const report = (status: BusinessGrounding["documents"]["status"], reason: string, records: BusinessGrounding["documents"]["records"] = []) =>
    onRead?.({ source: "catalog_sections", businessId, status, reason, retrievedAt: new Date().toISOString(), total: null, records });
  const modules = await runtimeModules(businessId);
  if (modules && !modules.includes("catalogs")) { report("unavailable", "module_disabled"); return null; }
  const db = createServiceSupabase();
  const catalogStarted = Date.now();
  const result = await db
    .from("catalogs")
    .select("*")
    .eq("business_id", businessId)
    .eq("active", true)
    .eq("index_status", "ready")
    .not("confirmed_at", "is", null)
    .limit(500);
  onTrace?.({ stage: "tools", label: "loadCatalogs", status: result.error ? "error" : "success", data: {
    input: { businessId, active: true, confirmed: true, indexStatus: "ready", limit: 500 },
    output: { count: result.data?.length ?? 0 }, durationMs: Date.now() - catalogStarted,
    error: result.error ? "Catalog context could not be loaded; product fallback retained" : null, readOnly: true,
  } });
  // Rollout compatibility: businesses using only products retain their existing path.
  if (result.error || !result.data?.length) {
    report(result.error ? "unavailable" : "no_match", result.error ? "read_failed" : "no_active_indexed_catalogs");
    return null;
  }
  const catalogs = result.data as Catalog[];
  const old = readContext(rawContext);
  let intent: "catalog" | "product" | "general" = execution ? "general" : routeIntent(message);
  if (intent === "product") { report("unverified", "not_relevant_to_structured_product_read"); return null; }
  const context =
    old?.pending && intent !== "catalog"
      ? {
          ...old,
          requirements: {
            ...old.requirements,
          },
          pending: undefined,
          turns: old.turns + 1,
        }
      : {
          query: message.slice(0, 2000),
          requirements: {} as Requirements,
          turns: 0,
          pending: undefined as keyof Requirements | undefined,
        };
  let query = [context.query, ...(old?.pending ? [message] : []), ...Object.values(context.requirements)].join(
    " ",
  );
  let vector: number[] = [];
  let understood = false;
  const supported: Record<string, string[]> = {
    brand: [...new Set(catalogs.flatMap((c) => c.metadata.brands ?? []))].slice(
      0,
      150,
    ),
    year: [...new Set(catalogs.flatMap((c) => c.metadata.years ?? []))].slice(
      0,
      150,
    ),
    category: [
      ...new Set(
        catalogs.flatMap((c) => [
          ...(c.metadata.categories ?? []),
          ...(c.metadata.productFamilies ?? []),
        ]),
      ),
    ].slice(0, 150),
    industry: [
      ...new Set(catalogs.flatMap((c) => c.metadata.industries ?? [])),
    ].slice(0, 150),
    market: [
      ...new Set(catalogs.flatMap((c) => c.metadata.markets ?? [])),
    ].slice(0, 150),
    language: [
      ...new Set(catalogs.flatMap((c) => c.metadata.languages ?? [])),
    ].slice(0, 150),
    purpose: ["technical", "commercial"],
    capacity: [],
  };
  if (process.env.OPENAI_API_KEY) {
    const client = new OpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      timeout: execution ? Math.max(1, Math.min(15000, execution.deadline - Date.now())) : 15000,
      maxRetries: 0,
    });
    try {
      if (execution && Date.now() >= execution.deadline) throw new Error("retrieval_budget_exhausted");
      const extractionRequest = {
        model: modelFor("customer"),
        store: false,
        max_output_tokens: 800,
        instructions: CATALOG_REQUIREMENTS_PROMPT(supported),
        input: JSON.stringify({ message, pendingField: old?.pending, requirements: context.requirements, ...(execution ? { history: execution.history.slice(-8), previousQuery: old?.query } : {}) }),
        text: {
          format: {
            type: "json_schema",
            name: "catalog_requirements",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: Object.keys(questions),
              properties: Object.fromEntries(
                Object.keys(questions).map((k) => [
                  k,
                  {
                    type: "object",
                    additionalProperties: false,
                    required: ["value", "evidence"],
                    properties: {
                      value: { type: ["string", "null"] },
                      evidence: { type: ["string", "null"] },
                    },
                  },
                ]),
              ),
            },
          },
        },
      } as const;
      if (execution) {
        Object.assign(extractionRequest.text.format, { schema: { type: "object", additionalProperties: false,
          required: ["domain", "continuePending", "evidence", "requirements"], properties: {
            domain: { type: "string", enum: ["catalog", "product", "general"] }, continuePending: { type: "boolean" }, evidence: { type: "string" },
            requirements: extractionRequest.text.format.schema,
          } } });
        Object.assign(extractionRequest, { instructions: extractionRequest.instructions + CATALOG_ROUTING_PROMPT() });
      }
      onTrace?.({ stage: "ai", label: "Requirements request sent", data: { request: extractionRequest } });
      const parsed = await client.responses.create(extractionRequest);
      onTrace?.({ stage: "ai", label: "Requirements response received", data: { response: parsed, usage: parsed.usage } });
      if (parsed.status === "completed") {
        const raw = JSON.parse(parsed.output_text);
        if (execution) {
          if (!raw || Object.keys(raw).length !== 4 || !["catalog", "product", "general"].includes(raw.domain) || typeof raw.continuePending !== "boolean"
            || typeof raw.evidence !== "string" || !raw.evidence.trim() || !message.includes(raw.evidence)) throw new Error("invalid_catalog_routing");
          intent = raw.domain;
          if (!raw.continuePending) { context.query = message.slice(0, 2000); context.requirements = {}; context.pending = undefined; context.turns = 0; }
        }
        const r = execution ? raw.requirements : raw;
        onTrace?.({ stage: "ai", label: "Requirements parsed", data: { parsed: r } });
        const keys = Object.keys(questions) as (keyof Requirements)[];
        if (!r || Object.keys(r).length !== keys.length || Object.keys(r).some(key => !keys.includes(key as keyof Requirements))) throw new Error("invalid_requirements");
        const extracted: Requirements = {};
        for (const k of keys) {
          const field = r[k];
          if (!field || Object.keys(field).length !== 2 || !Object.hasOwn(field, "value") || !Object.hasOwn(field, "evidence")) throw new Error("invalid_requirements");
          if (field.value === null && field.evidence === null) continue;
          if (typeof field.value !== "string" || !field.value.trim() || field.value.length >= 300
            || typeof field.evidence !== "string" || !field.evidence.trim() || !message.includes(field.evidence)
            || !(supported[k].includes(field.value) || message.includes(field.value))) throw new Error("invalid_requirements");
          extracted[k] = field.value;
        }
        Object.assign(context.requirements, extracted);
        understood = true;
      }
      if (execution && intent === "product") { report("unverified", "not_relevant_to_structured_product_read"); return null; }
      if (execution) query = [...new Set([context.query, message, ...Object.values(context.requirements)])].join(" ");
      if (execution && Date.now() >= execution.deadline) throw new Error("retrieval_budget_exhausted");
      const embeddingRequest = { model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, input: query };
      const embedding = await client.embeddings.create(embeddingRequest, execution ? { timeout: Math.max(1, execution.deadline - Date.now()) } : undefined);
      vector = embedding.data[0]?.embedding ?? [];
    } catch {
      onTrace?.({ stage: "ai", label: "Retrieval AI unavailable; progress retained", status: "error" });
      /* No lexical fallback may interpret the customer request. */
    }
  }
  if (!understood || vector.length !== EMBEDDING_DIMENSIONS || vector.some(value => !Number.isFinite(value))) {
    report("unavailable", "semantic_retrieval_unavailable");
    return { context: old ?? { query: "", requirements: {}, turns: 0 },
      clarification: "Nuk munda ta interpretoj kërkesën e katalogut. Progresi është ruajtur; provo përsëri.", documents: [], evidence: "" };
  }
  const searchStarted = Date.now();
  const found = await db.rpc("search_catalog_sections", {
    p_business: businessId,
    p_query: vector,
    p_text: query,
  });
  onTrace?.({ stage: "tools", label: "search_catalog_sections", status: found.error ? "error" : "success", data: {
    input: { businessId, query, vectorDimensions: vector.length }, output: found.data,
    durationMs: Date.now() - searchStarted, error: found.error ? "Catalog search failed" : null, readOnly: true,
  } });
  if (found.error) {
    report("unavailable", "section_read_failed");
    return intent === "catalog" || old?.pending
      ? {
          context,
          clarification:
            "Nuk munda ta kërkoj katalogun tani. Ju lutem provoni përsëri.",
          documents: [],
          evidence: "",
        }
      : null;
  }
  const ranked = rankCatalogs(
    catalogs,
    (found.data ?? []) as Hit[],
    query,
    context.requirements,
    Date.now(),
    execution ? { domain: intent, purpose: context.requirements.purpose ?? null } : undefined,
  );
  const best = ranked[0];
  if (intent === "general" && !old?.pending && (!best || best.relevance < 0.55)) {
    report("no_match", "insufficient_relevance_in_bounded_search");
    return null;
  }
  if (!best || best.relevance < 0.2) {
    report("no_match", "insufficient_relevance_in_bounded_search");
    const pending: keyof Requirements = context.requirements.market
      ? "market"
      : context.requirements.language
        ? "language"
        : context.requirements.industry
          ? "industry"
          : "category";
    return {
      context: {
        ...context,
        pending,
      },
      clarification: `Nuk gjeta një katalog të verifikuar për këto kërkesa. ${questions[pending]}`,
      documents: [],
      evidence: "",
    };
  }
  const required = best.catalog.qualification_fields.filter((k) =>
    Object.hasOwn(questions, k),
  ) as (keyof Requirements)[];
  if (!understood) {
    if (best.catalog.metadata.markets?.length) required.push("market");
    if (best.catalog.metadata.languages?.length) required.push("language");
  }
  const second = ranked[1];
  if (second && best.score - second.score < 0.08) {
    for (const [field, key] of [
      ["brand", "brands"],
      ["year", "years"],
      ["category", "categories"],
      ["language", "languages"],
      ["market", "markets"],
      ["industry", "industries"],
    ] as const)
      if (
        JSON.stringify(best.catalog.metadata[key]) !==
        JSON.stringify(second.catalog.metadata[key])
      )
        required.push(field);
  }
  if (
    second &&
    best.score - second.score < 0.1 &&
    best.catalog.use_when.includes("technical") !==
      second.catalog.use_when.includes("technical")
  )
    required.push("purpose");
  const missing = required.find((k) => !context.requirements[k]);
  if (missing) {
    report("unverified", "qualification_required");
    return {
      context: { ...context, pending: missing },
      clarification: questions[missing],
      documents: [],
      evidence: "",
    };
  }
  // How the owner lets the agent use this material: read it, send its link, or both (the default).
  const use = best.catalog.agent_use ?? "both";
  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  // A configured canonical origin prevents producing attacker-controlled document links.
  if (use !== "read" && !/^https?:\/\//.test(origin)) {
    report("unavailable", "canonical_origin_missing");
    return {
      context,
      clarification:
        "Nuk mund ta dërgoj linkun e katalogut tani. Ekipi do t’ju ndihmojë.",
      documents: [],
      evidence: "",
    };
  }
  const documents = use === "read" ? [] : [
    {
      id: best.catalog.id,
      title: best.catalog.title,
      url: `${origin}/api/catalogs/share/${best.catalog.share_token}`,
    },
  ];
  const sections = use === "send" ? [] : await qualifySections(best.sections, query, execution?.deadline, onTrace);
  const evidence = sections
    .slice(0, 4)
    .map((s) => `${s.heading}${s.page ? ` (faqe ${s.page})` : ""}\n${s.body.slice(0, 1800)}`)
    .join("\n\n");
  // A link the owner allows only to be sent is not read as information: the reply offers the link.
  if (use === "send") report("partial", "link_only_by_owner", documents.map(d => ({ ...d, excerpt: "" })));
  else report(evidence ? "partial" : "no_match", evidence ? "ranked_excerpts_not_complete_policy" : "no_relevant_sections",
    documents.map(d => ({ ...d, excerpt: evidence })));
  return {
    context: { ...context, pending: undefined },
    clarification: null,
    documents,
    evidence,
  };
}
