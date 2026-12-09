import { AttentionAutoReading, AttentionPilot, AttentionUnderstandingSwitch } from "@/components/business-assistant/attention-pilot";
import { ModuleDescription } from "@/components/dashboard/module-description";
import "@/components/dashboard/actions.css";
import Link from "next/link";
import { policyCatalog } from "@/lib/actions/policies";
import { toggleableModules } from "@/lib/dashboard/modules/registry";
import { loadAllowedModules } from "@/lib/dashboard/modules/entitlements";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { redirect, notFound } from "next/navigation";
import { saveActionPolicy } from "@/lib/actions/manage";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ActionForm } from "@/components/dashboard/action-form";
import { PageHeading } from "@/components/dashboard/ui";
import { isDetector } from "@/lib/business-assistant/attention-model";
import { FeatureSwitches } from "@/components/business-assistant/feature-switches";
import { featureSwitchIds, type FeatureSwitch } from "@/lib/business-assistant/feature-switches";
export default async function BusinessPermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");
  const { id } = await params;
  const db = createServiceSupabase();
  const [record, overrides, events, understanding, autoReading, features] = await Promise.all([
    db.from("businesses").select("id,name,slug,attention_detectors,attention_detector_revision").eq("id", id).maybeSingle(),
    db.from("business_actions").select("*").eq("business_id", id),
    db.from("action_executions").select("id,action_key,status,created_at").eq("business_id", id).order("created_at", { ascending: false }).limit(30),
    // Read apart: until its migration is applied the switch is simply not shown.
    db.from("businesses").select("attention_understanding").eq("id", id).maybeSingle(),
    db.from("businesses").select("attention_auto_reading").eq("id", id).maybeSingle(),
    // Each switch apart, so one whose migration is missing is left out instead of hiding the others.
    Promise.all(featureSwitchIds.map(async feature => {
      const read = await db.from("businesses").select(feature).eq("id", id).maybeSingle();
      const value = read.error ? undefined : (read.data as Record<string, unknown> | null)?.[feature];
      return [feature, typeof value === "boolean" ? value : undefined] as const;
    })),
  ]);
  const featureState = Object.fromEntries(features.filter(([, value]) => value !== undefined)) as Partial<Record<FeatureSwitch, boolean>>;
  if (record.error || overrides.error) return <p role="alert">Lejet nuk u ngarkuan. Provo përsëri.</p>;
  const business = record.data;
  if (!business) notFound();
  const [allowed, profile] = await Promise.all([loadAllowedModules(id), loadDashboardProfile(id)]);
  const allowedModules = new Set(allowed);
  const checks = await Promise.all(Object.keys(policyCatalog).filter(key => !key.startsWith("module.")).map(async key => {
    const result = await db.rpc("can_execute_business_action", { p_business: id, p_user: user.id, p_action: key, p_automated: false });
    return [key, result] as const;
  }));
  const permissions = new Map(checks);
  return <>
    <Link className="soft-link" href="/admin/businesses">← Bizneset</Link>
    <PageHeading eyebrow="Specifikat e biznesit" title={business.name} description="Leje të veçanta për modulet dhe aftësitë. Sipas paketës përdor rregullin e paketës; bllokimi global dhe varësitë kanë përparësi." />
    <AttentionPilot businessId={id} enabled={business.attention_detectors} revision={business.attention_detector_revision} />
    {!understanding.error && <AttentionUnderstandingSwitch businessId={id} enabled={understanding.data?.attention_understanding === true} />}
    {!understanding.error && !autoReading.error && <AttentionAutoReading businessId={id}
      kinds={((autoReading.data?.attention_auto_reading ?? []) as string[]).filter(isDetector)} understanding={understanding.data?.attention_understanding === true} />}
    <FeatureSwitches businessId={id} initial={featureState} />
    <div className="capability-grid">
              {Object.keys(policyCatalog).map(key => {
                const definition = policyCatalog[key];
                const existing = overrides.data?.find(o => o.business_id === business.id && o.action_key === key);
                const moduleId = toggleableModules.find(id => key === `module.${id}`);
                const provision = permissions.get(key);
                const allowed = moduleId ? allowedModules.has(moduleId) : provision?.data === true;
                return <article className="capability-card" key={`${business.id}:${key}`}>
                  <h3>{definition.name}</h3>
                  {moduleId ? <ModuleDescription moduleId={moduleId} /> : <p>{definition.description}</p>}
                  <p className="muted-copy">{!moduleId && provision?.error ? "Leja nuk u verifikua" : allowed ? "Lejohet" : "Nuk lejohet"}{moduleId && allowed ? profile?.enabledModules.includes(moduleId) ? " · aktiv në hapësirë" : " · joaktiv në hapësirë" : ""}</p>
                  <ActionForm action={saveActionPolicy} className="grid gap-3">
                    <input type="hidden" name="scope" value="business" />
                    <input type="hidden" name="target" value={business.id} />
                    <input type="hidden" name="action_key" value={key} />
                    <label>Leja<select className="field" name="enabled" defaultValue={existing?.enabled === true ? "true" : existing?.enabled === false ? "false" : "inherit"}>
                      <option value="inherit">Sipas paketës</option><option value="true">Lejo për këtë biznes</option><option value="false">Blloko për këtë biznes</option>
                    </select></label>
                    {(key === "business.provision" || key === "prospect.instagram_scan") && <label>{key === "prospect.instagram_scan" ? "Skanime në muaj" : "Krijime në muaj"} (bosh = sipas paketës)<input className="field" name="monthly_limit" type="number" min="0" defaultValue={existing?.monthly_limit ?? ""} /></label>}
                    <label>Afati i lejes (opsional)<input className="field" name="expires_at" type="date" defaultValue={existing?.expires_at ? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Tirane", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(new Date(existing.expires_at).getTime() - 1)) : ""} /></label>
                    <button className="btn btn-primary">Ruaj lejen</button>
                  </ActionForm>
                </article>;
              })}
            </div>

    <details className="detail-block"><summary>Ekzekutimet e fundit</summary>
      {events.error ? <p role="alert">Ekzekutimet nuk u ngarkuan.</p> : events.data?.length ? events.data.map(event => <p key={event.id}>{event.action_key} · {event.status} · {event.created_at}</p>) : <p>Ende nuk ka ekzekutime.</p>}
    </details>
  </>;
}
