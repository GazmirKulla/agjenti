"use client";
import { subscribeChanges } from "@/lib/realtime/browser";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./icon";
import { SourcesReview } from "./sources-review";
import type { SourcesState } from "@/lib/discovery/sources-step";
import "./knowledge-sources.css";

type Job = { id: string; source: "instagram" | "website"; status: string; created_at?: string; website?: string | null; error?: string | null; postCount?: number; canResume?: boolean };
type State = {
  available: boolean; error?: string;
  connection: { username: string | null } | null;
  instagramUsername: string | null; publicScanAvailable: boolean; publicScanUsed?: boolean;
  knowledgeCount?: number; jobs: Job[];
};

const running = (job?: Job) => job && ["queued", "running"].includes(job.status);
function status(job?: Job) {
  if (!job) return "Ende pa analizuar";
  if (running(job)) return "Po analizohet…";
  if (job.status === "completed") return job.postCount ? `Analizuar · ${job.postCount} postime` : "Analizuar";
  return job.error || "Analiza nuk përfundoi";
}

/** Where the agent learns from: the business's Instagram (connected or by
 * public username) and website. Results become Knowledge on this page. */
/** reviewHref: proposals are reviewed on their own page (Mëso Agjentin → Për shqyrtim); here only their count links there. */
export function KnowledgeSources({ slug, reviewHref }: { slug: string; reviewHref?: string }) {
  const endpoint = `/api/business-discovery?slug=${encodeURIComponent(slug)}`;
  const [state, setState] = useState<State | null>(null);
  const [username, setUsername] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean; lines?: { status: string; text: string }[] } | null>(null);

  const [review, setReview] = useState<SourcesState["review"]>(null);
  const router = useRouter();
  const resuming = useRef(false);
  const load = useCallback(async () => {
    const response = await fetch(endpoint, { cache: "no-store" });
    const data = await response.json().catch(() => null) as State | null;
    if (response.ok && data) setState(data);
    // What a scan found waits here for the owner's confirmation.
    const sources = await fetch(`/api/business-sources?slug=${encodeURIComponent(slug)}`, { cache: "no-store" }).then((r) => r.ok ? r.json() as Promise<SourcesState> : null).catch(() => null);
    setReview(sources?.review ?? null);
    // A step whose worker stopped is picked up again while the page is open.
    if (data?.jobs?.some((job) => job.canResume) && !resuming.current) {
      resuming.current = true;
      void fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resume" }) })
        .catch(() => null).finally(() => { resuming.current = false; });
    }
    return data;
  }, [endpoint, slug]);
  useEffect(() => { void load(); }, [load]);
  const instagramJob = state?.jobs.find((j) => j.source === "instagram");
  const websiteJob = state?.jobs.find((j) => j.source === "website");
  useEffect(() => {
    const unsubscribe = subscribeChanges(["discovery"], async () => { await load(); });
    return () => unsubscribe();
  }, [load]);

  async function post(body: Record<string, unknown>, success: string) {
    setBusy(true); setMessage(null);
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { setMessage({ text: result.error || "Veprimi nuk u krye. Provo përsëri.", error: true, lines: result.report }); return; }
      setMessage({ lines: result.report, text: typeof result.waiting === "boolean" && result.waiting
        ? "Username u ruajt. Leximi me username po aktivizohet; Instagram-i do të analizohet vetë sapo të jetë gati."
        : success });
      if (body.action === "instagram_username") setUsername("");
      if (body.source === "website") setWebsite("");
      await load();
    } catch (error) { setMessage({ text: error instanceof Error ? error.message : "Veprimi nuk u krye.", error: true }); }
    finally { setBusy(false); }
  }

  if (!state) return <section className="knowledge-sources" aria-busy="true"><p className="muted-copy">Duke ngarkuar burimet…</p></section>;
  if (!state.available) return null;
  const connected = state.connection?.username;
  const saved = state.instagramUsername;
  return (
    <section className="knowledge-sources" aria-labelledby="knowledge-sources-title">
      <header>
        <h2 id="knowledge-sources-title">Nga ku mëson Agjenti</h2>
        <p>{reviewHref
          ? "Agjenti lexon Instagram-in dhe website-in e biznesit. Çfarë gjen pret te Për shqyrtim dhe nuk përdoret pa vendimin tënd; ndryshimet e tua nuk mbishkruhen."
          : "Agjenti lexon Instagram-in dhe website-in e biznesit dhe i shton njohuritë këtu. Ndryshimet që bën ti nuk mbishkruhen."}
          {" "}Çdo javë, për bizneset aktive, burimet rilexohen vetë; çfarë është e re ose ndryshe të vjen si propozim.</p>
        <button type="button" className="btn btn-ghost" disabled={busy}
          onClick={() => void post({ action: "refresh_sources" }, "Rifreskimi nisi. Çfarë është e re ose ndryshe do të shfaqet si propozim për ta shqyrtuar.")}>Rifresko burimet</button>
      </header>
      {review && reviewHref && review.knowledge.length > 0 && <Link className="settings-agent-link" href={reviewHref}>
        <Icon name="check" size={18} />
        <span><b>{review.knowledge.length === 1 ? "1 propozim pret shqyrtimin tënd" : `${review.knowledge.length} propozime presin shqyrtimin tënd`}</b><small>Krahasoje me atë që përdor Agjenti tani, provoje dhe publikoje.</small></span>
        <span aria-hidden="true">→</span>
      </Link>}
      {review && !reviewHref && <SourcesReview slug={slug} review={review} immediate onChanged={(text) => {
        setMessage({ text });
        // The accepted entry appears in the list below; the remaining proposals reload.
        router.refresh(); void load();
      }} onDone={(published) => {
        setReview(null);
        setMessage({ text: published ? `${published} njohuri u publikuan.` : "Propozimi u mbyll." });
        // The confirmed entries appear in the list below.
        window.location.reload();
      }} />}
      <div className="knowledge-source-grid">
        <article className="knowledge-source">
          <span className="knowledge-source-icon is-instagram"><Icon name="instagram" size={20} /></span>
          <div className="knowledge-source-body">
            <h3>Instagram</h3>
            {connected ? <>
              <p>@{connected} · llogaria e lidhur te Kanalet</p>
              <p className="knowledge-source-status">{status(instagramJob)}</p>
              <button type="button" className="btn btn-ghost" disabled={busy || !!running(instagramJob)}
                onClick={() => void post({ action: "start", source: "instagram", force: true }, "Analiza nisi. Njohuritë shfaqen këtu kur të përfundojë.")}>
                {instagramJob ? "Analizo përsëri" : "Analizo postimet"}
              </button>
            </> : <>
              <p>{saved ? `@${saved} · profili publik` : "Shkruaj username-in që Agjenti të mësojë nga profili dhe 5 postimet e fundit publike."}</p>
              {saved && <p className="knowledge-source-status">{instagramJob ? status(instagramJob) : state.publicScanAvailable ? "Ende pa analizuar" : "Do të analizohet sapo leximi me username të aktivizohet"}</p>}
              {state.publicScanUsed ? (
                <p className="knowledge-source-hint">Profili publik analizohet vetëm një herë.</p>
              ) : <>
                <form className="knowledge-source-form" onSubmit={(e) => { e.preventDefault(); void post({ action: "instagram_username", username }, state.publicScanAvailable ? "Username u ruajt dhe analiza nisi. Kur të mbarojë, të tregojmë çfarë gjeti për ta konfirmuar." : "Username u ruajt."); }}>
                  <input className="field" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={saved ? `@${saved}` : "@dyqani.im"}
                    aria-label="Username i Instagram-it" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={80} />
                  <button className="btn btn-primary" type="submit" disabled={busy || !username.trim()}>{saved ? "Ndrysho" : "Ruaj"}</button>
                </form>
                {saved && state.publicScanAvailable && !running(instagramJob) && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void post({ action: "instagram_username", username: saved }, "Analiza nisi.")}>
                    {instagramJob ? "Provo përsëri" : "Analizo tani"}
                  </button>
                )}
              </>}
              <p className="knowledge-source-hint">Për analizë më të plotë dhe për bisedat, <Link href={`/b/${slug}/integrations`}>lidhe Instagram-in te Kanalet</Link>.</p>
            </>}
          </div>
        </article>
        <article className="knowledge-source">
          <span className="knowledge-source-icon"><Icon name="globe" size={20} /></span>
          <div className="knowledge-source-body">
            <h3>Website i biznesit</h3>
            <p>{websiteJob?.website ?? "Shto faqen e biznesit që Agjenti të lexojë ofertën dhe kontaktet."}</p>
            {websiteJob && <p className="knowledge-source-status">{status(websiteJob)}</p>}
            <form className="knowledge-source-form" onSubmit={(e) => { e.preventDefault(); void post({ action: "start", source: "website", website: /^https?:\/\//i.test(website.trim()) ? website.trim() : `https://${website.trim()}`, force: true, review: true }, "Analiza e website-it nisi. Kur të mbarojë, të tregojmë çfarë gjeti për ta konfirmuar."); }}>
              <input className="field" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder={websiteJob?.website ?? "https://"}
                aria-label="Adresa e website-it" maxLength={2000} />
              <button className="btn btn-primary" type="submit" disabled={busy || !website.trim() || !!running(websiteJob)}>Analizo</button>
            </form>
          </div>
        </article>
      </div>
      {message && <div role={message.error ? "alert" : "status"} className={message.error ? "knowledge-source-error" : "knowledge-source-message"}>
        <p>{message.text}</p>
        {message.lines?.length ? <ul className="knowledge-source-report">{message.lines.map(line => <li key={line.text} data-status={line.status}>{line.text}</li>)}</ul> : null}
      </div>}
      <Link className="soft-link knowledge-source-more" href={`/b/${slug}/sources`}>Shiko analizën e plotë →</Link>
    </section>
  );
}
