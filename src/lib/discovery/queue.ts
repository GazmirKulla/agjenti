import { withAiUsage } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { recordCompleted, recordStepFailed } from "@/lib/tracking/system-events";
import { createServiceSupabase } from "@/lib/supabase/service";
import { extractInstagram, extractInstagramPublic, extractWebsite } from "@/lib/business-intelligence/ingestion";
import { normalizeSource } from "@/lib/business-intelligence/normalization";
import { emptyDraft, mergeDraft, NoSupportedFactsError, type Entity, type Draft } from "@/lib/business-intelligence/model";
import { classifyBusiness, meaningfulEntities, mergedReview } from "./proposal";
import { automaticSetup, businessContext, contextDraft, manualContextSignals, profileKnowledge } from "./context";
import { scanKnowledge, withoutScanKnowledge } from "@/lib/business-intelligence/scan-routing";
import { IMAGE_BATCH_SIZE, type DiscoveryImage } from "./images";
import type { ScanPreview } from "./previews";
import type { InstagramBusinessProfile } from "@/lib/instagram/business-profile";
import type { InstagramPost } from "@/lib/instagram/media";
import { parseBusinessProcess, prepareBusinessProcess, processSources, type BusinessProcess } from "./business-process";
import { rebuildProfileFromModules } from "@/lib/dashboard/profile/generate";
import { discoveryTextBatch } from "./text-batches";
import { onboardingProcess } from "./process-starter";
import { oneEntryPerTitle, reorganizeKnowledge } from "./reorganize";
import { markWebsiteKnowledge } from "@/lib/knowledge/source-check";

type Checkpoint = {
  text?: string; reference?: string; note?: string; website?: string | null;
  postCount?: number; images?: DiscoveryImage[]; entities?: Entity[];
  previews?: ScanPreview[]; pageCount?: number;
  nextImage?: number; nextText?: number; warnings?: string[];
  draft?: Draft;
  profile?: InstagramBusinessProfile;
  /** Onboarding: everything found, merged by the AI, waiting to be proposed. */
  organized?: Entity[];
  organizeTried?: boolean;
};
type Job = {
  id: string; business_id: string; source: "instagram" | "website";
  user_id?: string | null;
  /** Instagram is read through the business's connection or, publicly, by username. */
  input: { url?: string; connectionId?: string; generation?: string; username?: string;
    /** Ends as a proposal the owner confirms, instead of applying itself. */
    review?: boolean;
    /** Website pages to read (the first page counts). */
    pages?: number;
    /** "company": the about and contact pages, for onboarding. */
    focus?: "company" };
  stage: string; checkpoint: Checkpoint; lease_token: string;
  attempts: number; created_at?: string;
};

export type ScanOptions = { review?: boolean; pages?: number; focus?: "company" };

export async function enqueueDiscovery(businessId: string, userId: string, source: "instagram" | "website", website?: string, force = false, options: ScanOptions = {}) {
  const db = createServiceSupabase();
  let input: Job["input"];
  if (source === "instagram") {
    const { data, error } = await db.from("instagram_connections").select("id,discovery_generation").eq("business_id", businessId).eq("status", "connected").maybeSingle();
    if (error || !data) throw new Error("Lidh Instagram-in përpara analizës.");
    input = { connectionId: data.id, generation: data.discovery_generation };
  } else {
    const url = new URL(website?.trim() ?? "");
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.href.length > 2000) throw new Error("Vendos një website të vlefshëm.");
    url.hash = "";
    input = { url: url.href, ...(options.pages ? { pages: Math.max(1, Math.min(8, Math.floor(options.pages))) } : {}) };
  }
  if (options.review) input.review = true;
  if (options.focus === "company" && source === "website") input.focus = "company";
  const { data, error } = await db.rpc("enqueue_business_discovery", { p_business: businessId, p_user: userId, p_source: source, p_input: input, p_force: force });
  if (error) throw new Error(error.message);
  return data as string;
}

/** A public Instagram read by username: needs no connection of the business. */
export async function enqueuePublicInstagram(businessId: string, userId: string, username: string, force = false, options: ScanOptions = {}) {
  const input = { username, ...(options.review ? { review: true } : {}) };
  const { data, error } = await createServiceSupabase().rpc("enqueue_business_discovery", { p_business: businessId, p_user: userId, p_source: "instagram", p_input: input, p_force: force });
  if (error) throw new Error(error.message);
  return data as string;
}

async function validConnection(job: Job) {
  if (job.source !== "instagram" || job.input.username) return;
  const db = createServiceSupabase();
  const { data, error } = await db.from("instagram_connections").select("id").eq("id", job.input.connectionId!).eq("business_id", job.business_id).eq("discovery_generation", job.input.generation!).eq("status", "connected").maybeSingle();
  if (error || !data) throw new Error("connection_changed");
}

async function checkpoint(job: Job, data: Checkpoint, stage: string, error: string | null = null) {
  const result = await createServiceSupabase().rpc("checkpoint_business_discovery", { p_job: job.id, p_lease: job.lease_token, p_checkpoint: data, p_stage: stage, p_error: error });
  if (result.error) throw new Error("checkpoint_failed");
  if (!result.data) throw new Error("lease_expired");
}

export async function processDiscoveryStep(job: Job) {
  const db = createServiceSupabase();
  const data = job.checkpoint;
  await validConnection(job);
  if (job.stage === "capture") {
    const captured = job.source === "website" ? await extractWebsite(job.input.url!, job.input.focus === "company" ? "company" : "onboarding", job.input.pages)
      : job.input.username ? await extractInstagramPublic(job.input.username, await previewedInstagram(job.business_id, job.input.username))
      : await extractInstagram(job.business_id);
    // Do not persist the decrypted token, fetch Request, or provider errors.
    const ig = job.source === "instagram" ? captured as Awaited<ReturnType<typeof extractInstagram>> : null;
    const web = job.source === "website" ? captured as Awaited<ReturnType<typeof extractWebsite>> : null;
    const next: Checkpoint = { text: captured.text, reference: captured.reference, note: captured.note, entities: [], images: ig?.images ?? [], postCount: ig?.postCount, website: ig?.website ?? null, profile: ig?.profile, previews: web?.previews ?? [], pageCount: web?.pageCount ?? 0 };
    await validConnection(job);
    return checkpoint(job, next, "text");
  }
  if (job.stage === "text") {
    let entities: Entity[] = [];
    const batch = discoveryTextBatch(data.text ?? "", data.nextText ?? 0);
    try { entities = businessContext(meaningfulEntities(await normalizeSource(batch.text, job.source, data.reference!, "knowledge", [], "onboarding"))); }
    catch (error) {
      // Empty captions are common. Images can still provide the first useful facts.
      if (!(error instanceof NoSupportedFactsError)) throw error;
    }
    const merged = mergeDraft(contextDraft(data.draft ?? { ...emptyDraft(), entities: data.entities ?? [] }), entities);
    return checkpoint(job, { ...data, entities: merged.entities, draft: merged, nextText: batch.next }, !batch.done ? "text" : data.images?.length ? "images" : "finish");
  }
  if (job.stage === "images") {
    const offset = data.nextImage ?? 0;
    const batch = (data.images ?? []).slice(offset, offset + IMAGE_BATCH_SIZE);
    const text = batch.map((image) => `Post: ${image.postUrl ?? image.id}\n${image.caption}\nImage URL: ${image.url}`).join("\n\n");
    const entities = data.entities ?? [];
    let warnings = data.warnings ?? [];
    try {
      const extracted = businessContext(meaningfulEntities(await normalizeSource(text, "instagram", data.reference!, "knowledge", batch, "onboarding")));
      // Merge conflicts are retained in the source checkpoint and final draft.
      const merged = mergeDraft(contextDraft(data.draft ?? { ...emptyDraft(), entities: data.entities ?? [] }), extracted);
      return checkpoint(job, { ...data, entities: merged.entities, draft: merged, nextImage: offset + batch.length }, offset + batch.length < (data.images?.length ?? 0) ? "images" : "finish");
    } catch (error) {
      if (!(error instanceof NoSupportedFactsError)) {
        // Retry provider failures; the successful text/previous images are checkpointed.
        if (job.attempts < 3) throw error;
        warnings = [...warnings, "Një grup fotosh nuk u analizua pas tri provash. Rezultati përfshin tekstet dhe fotot e tjera."];
      }
      warnings = [...warnings, "Disa foto nuk dhanë informacion të përdorshëm."];
    }
    return checkpoint(job, { ...data, entities, warnings, nextImage: offset + batch.length }, offset + batch.length < (data.images?.length ?? 0) ? "images" : "finish");
  }
  if (job.stage !== "finish") throw new Error("invalid_stage");
  const { data: state, error } = await db.from("business_discovery").select("*").eq("business_id", job.business_id).single();
  if (error || !state) throw new Error("discovery_unavailable");
  let draft = mergedReview(state.draft as Draft, contextDraft(data.draft ?? { ...emptyDraft(), entities: data.entities ?? [] }));
  const signals = (state.signals_source === "manual" && state.signals) || manualContextSignals(state.baseline) || await classifyBusiness(contextDraft(draft));
  const setup = automaticSetup(draft, signals, state.baseline, state.generated_agent);
  // Contact, policies and business descriptions also become source-backed
  // Knowledge, instead of requiring a profile confirmation form.
  draft = mergeDraft(draft, profileKnowledge(draft));
  const previousProcess = parseBusinessProcess(state.operating_workflow, state.operating_workflow?.source === "manual");
  let process: BusinessProcess | null = null;
  const excludedProcess = draft.reviewPreferences?.excludedTargets.includes("workflow") || (draft.reviewPreferences?.enabledModules && !draft.reviewPreferences.enabledModules.includes("workflows"));
  if (!excludedProcess && (!previousProcess || previousProcess.source !== "manual")) {
    try { process = await prepareBusinessProcess(processSources(draft, data.text ?? "", data.reference ?? `instagram:${job.business_id}`, previousProcess)); }
    catch { data.warnings = [...(data.warnings ?? []), "Njohuritë u përgatitën; rrjedha e biznesit mund të plotësohet më vonë te Workflow."]; }
    process = onboardingProcess(signals, process);
  }
  if (process?.enabled && setup.profile.source === "generated" && !draft.reviewPreferences) setup.profile = { ...rebuildProfileFromModules([...setup.profile.enabledModules, "workflows"], signals), source: "generated" };
  const knowledge = scanKnowledge(draft);
  draft = withoutScanKnowledge(draft, knowledge);
  await validConnection(job);
  if (job.input.review) {
    // Onboarding: Instagram first, then the website the owner confirmed. The last
    // source merges everything found into one list before proposing it.
    const websiteNext = job.source === "instagram" ? await confirmedWebsiteWaiting(job.business_id) : null;
    if (!websiteNext && !data.organized && !data.organizeTried) {
      const organized = await reorganizeKnowledge(job.business_id, job.id, job.source, knowledge);
      return checkpoint(job, { ...data, organizeTried: true, ...(organized ? { organized } : {}) }, "finish");
    }
    // Knowledge waits inactive; the panel, agent and process wait for the owner.
    // The website read again: mark what it no longer says (the owner decides what to do with it).
    if (job.source === "website") await markWebsiteKnowledge(job.business_id, data.text ?? "").catch(() => undefined);
    const proposal = await db.rpc("finish_discovery_review", { p_job: job.id, p_lease: job.lease_token, p_revision: state.revision, p_draft: draft, p_signals: signals, p_knowledge: oneEntryPerTitle(data.organized ?? knowledge), p_review: { profile: setup.profile, agent: setup.agent, process } });
    if (proposal.error) throw new Error(["PGRST202", "42883"].includes(proposal.error.code) ? "scan_migration_required" : proposal.error.message);
    if (!proposal.data) return checkpoint(job, data, "finish");
    if (websiteNext && job.user_id)
      await enqueueWebsiteReview(job.business_id, job.user_id, websiteNext).catch(() => console.error("[discovery] confirmed website was not queued"));
    return;
  }
  const finished = await db.rpc("finish_discovery_with_process", { p_job: job.id, p_lease: job.lease_token, p_revision: state.revision, p_draft: draft, p_signals: signals, p_knowledge: knowledge, p_profile: setup.profile, p_answers: setup.answers, p_agent: setup.agent, p_process: process, p_process_revision: state.process_revision ?? 0, p_source_profile: data.profile ?? null, p_warnings: (data.warnings ?? []).slice(-20) });
  if (finished.error) throw new Error(["PGRST202", "42883"].includes(finished.error.code) ? "scan_migration_required" : finished.error.message);
  if (!finished.data) return checkpoint(job, data, "finish");
  if (job.source === "instagram" && data.website && job.user_id && !(await websiteReadSince(job))) {
    // A public website supplied by the profile enriches context without a form.
    // A rescan must enrich from a fresh website read, not reuse an older result,
    // but never replaces a website the owner gave (or that was read) since.
    await enqueueDiscovery(job.business_id, job.user_id, "website", data.website, true).catch(() => console.error("[discovery] optional website was not queued"));
  }
}

/** The profile and posts read moments ago for the onboarding preview, so the
 * analysis does not pay for the same read twice. */
async function previewedInstagram(businessId: string, username: string) {
  const { data } = await createServiceSupabase().from("business_source_previews").select("instagram").eq("business_id", businessId).maybeSingle();
  const saved = data?.instagram as { username?: string; fetchedAt?: string; profile?: InstagramBusinessProfile; posts?: InstagramPost[] } | null;
  if (!saved?.profile || !Array.isArray(saved.posts) || saved.username !== username) return null;
  // Instagram image links expire; an old read is fetched again.
  if (!saved.fetchedAt || Date.now() - new Date(saved.fetchedAt).getTime() > 6 * 3600_000) return null;
  return { profile: saved.profile, posts: saved.posts };
}

/** The confirmed website: its home, about and contact pages, as a proposal. */
export function enqueueWebsiteReview(businessId: string, userId: string, url: string) {
  return enqueueDiscovery(businessId, userId, "website", url, true, { review: true, pages: 3, focus: "company" });
}

/** The website the owner confirmed in onboarding that is not read yet, if any. */
export async function confirmedWebsiteWaiting(businessId: string) {
  const db = createServiceSupabase();
  const [{ data }, { data: job }] = await Promise.all([
    db.from("business_source_previews").select("website").eq("business_id", businessId).maybeSingle(),
    db.from("business_discovery_jobs").select("id").eq("business_id", businessId).eq("source", "website")
      .not("input->>review", "is", null).neq("status", "failed").limit(1).maybeSingle(),
  ]);
  const website = data?.website as { url?: string; confirmed?: boolean } | null;
  return website?.confirmed && website.url && !job ? website.url : null;
}

/** A website scan that is still going, or finished after this Instagram scan began. */
async function websiteReadSince(job: Job) {
  const { data } = await createServiceSupabase().from("business_discovery_jobs").select("status,updated_at")
    .eq("business_id", job.business_id).eq("source", "website").in("status", ["queued", "running", "completed"])
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (!data) return false;
  return data.status !== "completed" || !job.created_at || new Date(data.updated_at) >= new Date(job.created_at);
}

export async function runDiscoveryQueue(businessId: string | null = null, budgetMs = 110000) {
  const started = Date.now();
  let processed = 0;
  // One leased phase at a time. Leave enough room for a bounded 60s AI call;
  // cron or the next UI wake continues checkpoints, without an open browser.
  while (Date.now() - started < budgetMs - 65000) {
    const claim = await createServiceSupabase().rpc("claim_business_discovery", { p_business: businessId });
    if (claim.error) throw new Error("discovery_queue_unavailable");
    const job = (claim.data as Job[] | null)?.[0];
    if (!job) break;
    try {
      await withAiUsage(job.business_id, () => withAiWorkload("system.discovery", () => processDiscoveryStep(job)));
      if (job.stage === "finish") {
        const { data: after } = await createServiceSupabase().from("business_discovery_jobs").select("status").eq("id", job.id).maybeSingle();
        if (after?.status === "completed") await recordCompleted("system.discovery", job.business_id, job.id);
      }
    }
    catch (error) {
      console.error("[discovery]", job.source, job.stage, error instanceof Error ? error.message.slice(0, 300) : "unknown");
      await recordStepFailed("system.discovery", job.business_id, `${job.source}_${job.stage}`, error, job.id);
      const message = error instanceof Error && error.message === "scan_migration_required" ? "Konfigurimi automatik kërkon migrimin 20261008160000_business_process.sql në databazë, pas migrimeve ekzistuese. Kontakto administratorin." : "Analiza u ndërpre. Do të provohet përsëri; mund të vazhdosh edhe manualisht.";
      await checkpoint(job, job.checkpoint, job.stage, message).catch(() => {});
    }
    processed++;
  }
  return processed;
}
