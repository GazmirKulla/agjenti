"use client";
import { allPlaces, placeById, placeLabel, placesNamed } from "@/lib/places";
import { timezoneLabel } from "@/lib/dates/timezone-label";
import { useState } from "react";
import { ActionForm, type ActionResult } from "@/components/dashboard/action-form";
import { Icon } from "@/components/dashboard/icon";
import { missingFields, socialNetworks, weekdays, type BusinessProfile, type HoursException, type Interval, type Social } from "@/lib/business-profile/model";
import type { ProfileSuggestion } from "@/lib/business-profile/service";

type Section = "identity" | "contacts" | "location" | "hours";
const networkLabels: Record<Social["network"], string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", whatsapp: "WhatsApp", other: "Tjetër" };
const stable = (value: unknown): string => Array.isArray(value) ? `[${value.map(stable).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().filter(key => (value as Record<string, unknown>)[key] !== undefined).map(key => `${key}:${stable((value as Record<string, unknown>)[key])}`).join(",")}}` : JSON.stringify(value);
const fieldIcons: Record<string, string> = { description: "edit", activity: "briefcase", phone: "phone", email: "mail", website: "globe", socials: "instagram",
  address: "pin", maps_url: "link", point: "pin", directions: "arrow", note: "edit" };
// Monday first, as owners read a week.
const weekOrder = [1, 2, 3, 4, 5, 6, 0];

/** The public profile in four groups, saved once with Ruaj through the shared configuration change. */
export function ProfileEditor({ initial, updatedAt, requestId, timezone, suggestions, settingsHref, action }: {
  initial: BusinessProfile; updatedAt: string; requestId: string; timezone: string | null; suggestions: ProfileSuggestion[]; settingsHref: string;
  action: (data: FormData) => Promise<ActionResult | void>;
}) {
  const [profile, setProfile] = useState<BusinessProfile>(initial);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const set = <S extends Section>(section: S, patch: Partial<NonNullable<BusinessProfile[S]>>) =>
    setProfile(current => ({ ...current, [section]: { ...(current[section] ?? {}), ...patch } }));
  const reveal = (key: string) => { setShown(current => new Set(current).add(key)); requestAnimationFrame(() => document.getElementById(`profile-${key}`)?.focus()); };
  // Key order differs between what was edited and what the server stored; compare the content.
  const dirty = stable(profile) !== stable(initial);

  // A field the profile does not have yet is an action, never an empty "closed" value.
  const field = (section: Section, key: string, label: string, _add: string, value: string | undefined, input: (props: { id: string; value: string; onChange: (value: string) => void }) => React.ReactNode, hint?: string) => {
    if (!value && !shown.has(key)) return null;
    return <label className="form-label profile-field" htmlFor={`profile-${key}`}><span className="profile-field-label"><Icon name={fieldIcons[key] ?? "edit"} size={15} />{label}</span>
      {input({ id: `profile-${key}`, value: value ?? "", onChange: next => set(section, { [key]: next } as never) })}
      {hint && <small className="muted-copy">{hint}</small>}
    </label>;
  };
  // What a group does not say yet, as one row of actions; a missing field is never shown as an empty "closed" value.
  const adds = (items: { key: string; add: string; value: unknown; onAdd?: () => void }[]) => {
    const open = items.filter(item => !item.value && !shown.has(item.key));
    return open.length ? <div className="profile-adds">{open.map(item => <button key={item.key} type="button" className="profile-add" onClick={item.onAdd ?? (() => reveal(item.key))}>
      <Icon name={fieldIcons[item.key] ?? "plus"} size={15} />{item.add}</button>)}</div> : null;
  };
  const head = (section: Section, icon: string, title: string, note: React.ReactNode, filled: number, total: number) => <header className="profile-group-head">
    <span className="profile-group-icon" aria-hidden="true"><Icon name={icon} size={20} /></span>
    <div><h2 id={`profile-${section}-title`}>{title}</h2>{note && <p className="muted-copy">{note}</p>}</div>
    <span className={`profile-group-state ${filled === total ? "is-full" : filled ? "is-partial" : ""}`}>{filled === total ? "Plotësuar" : `${filled} nga ${total}`}</span>
  </header>;
  const missing = missingFields(profile);
  const text = (props: { id: string; value: string; onChange: (value: string) => void }, type = "text", placeholder?: string) =>
    <input id={props.id} className="field" type={type} value={props.value} placeholder={placeholder} onChange={event => props.onChange(event.target.value)} />;
  const area = (props: { id: string; value: string; onChange: (value: string) => void }, rows = 3) =>
    <textarea id={props.id} className="field" rows={rows} value={props.value} onChange={event => props.onChange(event.target.value)} />;

  const weekly = profile.hours?.weekly ?? [], closed = profile.hours?.closed_days ?? [], exceptions = profile.hours?.exceptions ?? [];
  const setHours = (patch: Partial<NonNullable<BusinessProfile["hours"]>>) => set("hours", patch);
  const dayState = (day: number) => weekly.some(item => item.day === day) ? "open" : closed.includes(day) ? "closed" : "unknown";
  const setDay = (day: number, state: string) => setHours({
    weekly: state === "open" ? [...weekly.filter(item => item.day !== day), { day, open: "09:00", close: "17:00" }] : weekly.filter(item => item.day !== day),
    closed_days: state === "closed" ? [...closed.filter(item => item !== day), day] : closed.filter(item => item !== day),
  });
  const setInterval = (index: number, patch: Partial<Interval>) => setHours({ weekly: weekly.map((item, i) => i === index ? { ...item, ...patch } : item) });
  const socials = profile.contacts?.socials ?? [];

  return <ActionForm action={action} className="profile-editor">
    <input type="hidden" name="profile" value={JSON.stringify(profile)} />
    <input type="hidden" name="expected" value={updatedAt} />
    <input type="hidden" name="request_id" value={requestId} />

    {missing.length > 0 && <div className="profile-missing" role="status">
      <Icon name="info" size={18} />
      <div><p>Profili nuk thotë ende këto. Agjenti i thotë si të panjohura dhe nuk shpik vlera.</p>
        <div className="profile-missing-chips">{missing.map(item => <button key={item.key} type="button" onClick={() => {
          if (item.key === "hours") document.getElementById("profile-hours")?.scrollIntoView({ behavior: "smooth", block: "start" });
          else reveal(item.key);
        }}><Icon name="plus" size={13} />{item.label}</button>)}</div></div>
    </div>}

    {suggestions.length > 0 && <section className="panel section-pad profile-suggestions" aria-label="Sugjerime nga burimet">
      <p><Icon name="spark" size={16} /> <b>Nga burimet e biznesit</b> · shiko dhe përdor nëse janë të sakta; ruhen vetëm me Ruaj.</p>
      {suggestions.map(suggestion => <div key={suggestion.field} className="profile-suggestion">
        <span>{suggestion.field === "website" ? "Website-i" : "Instagram-i"}: <b>{suggestion.value}</b> <small className="muted-copy">({suggestion.source})</small></span>
        <button type="button" className="btn btn-ghost" onClick={() => suggestion.field === "website" ? set("contacts", { website: suggestion.value })
          : set("contacts", { socials: [...socials, { network: "instagram", url: suggestion.value }] })}>Përdor</button>
      </div>)}
    </section>}

    <section className="panel section-pad profile-group" id="profile-identity" aria-labelledby="profile-identity-title">
      {head("identity", "briefcase", "Identiteti", <>Kush jeni. Emri dhe logoja ndryshohen te <a className="inline-link" href={settingsHref}>Cilësimet e biznesit</a>.</>,
        [profile.identity?.description, profile.identity?.activity].filter(Boolean).length, 2)}
      {field("identity", "description", "Përshkrimi", "Shto përshkrimin", profile.identity?.description, props => area(props, 4), "Çfarë është biznesi, me pak fjalë, siç ia thotë Agjenti klientit.")}
      {field("identity", "activity", "Veprimtaria", "Shto veprimtarinë", profile.identity?.activity, props => text(props, "text", "p.sh. Dyqan lodrash prej druri"))}
      {adds([{ key: "description", add: "Përshkrimi", value: profile.identity?.description }, { key: "activity", add: "Veprimtaria", value: profile.identity?.activity }])}
    </section>

    <section className="panel section-pad profile-group" id="profile-contacts" aria-labelledby="profile-contacts-title">
      {head("contacts", "phone", "Kontaktet publike", "Ato që Agjenti u jep klientëve. Kontaktet e llogarisë, faturimit dhe njoftimeve mbeten te Cilësimet.",
        [profile.contacts?.phone, profile.contacts?.email, profile.contacts?.website, socials.length].filter(Boolean).length, 4)}
      {field("contacts", "phone", "Telefoni", "Shto telefonin", profile.contacts?.phone, props => text(props, "tel", "+355 69 …"))}
      {field("contacts", "email", "Email-i", "Shto email-in", profile.contacts?.email, props => text(props, "email"))}
      {field("contacts", "website", "Website-i", "Shto website-in", profile.contacts?.website, props => text(props, "url", "https://"))}
      {socials.length > 0 && <div className="form-label profile-field"><span className="profile-field-label"><Icon name="instagram" size={15} />Rrjetet sociale</span>
        {socials.map((social, index) => <div key={index} className="profile-row">
          <select className="field" aria-label="Rrjeti" value={social.network} onChange={event => set("contacts", { socials: socials.map((item, i) => i === index ? { ...item, network: event.target.value as Social["network"] } : item) })}>
            {socialNetworks.map(network => <option key={network} value={network}>{networkLabels[network]}</option>)}</select>
          <input className="field" aria-label="Lidhja" value={social.url} placeholder="https://" onChange={event => set("contacts", { socials: socials.map((item, i) => i === index ? { ...item, url: event.target.value } : item) })} />
          <button type="button" className="btn btn-ghost" onClick={() => set("contacts", { socials: socials.filter((_, i) => i !== index) })}>Hiq</button>
        </div>)}
        {socials.length < 8 && <button type="button" className="profile-add profile-add-inline" onClick={() => set("contacts", { socials: [...socials, { network: "instagram", url: "" }] })}><Icon name="plus" size={15} />Një rrjet tjetër</button>}
      </div>}
      {adds([{ key: "phone", add: "Telefoni", value: profile.contacts?.phone }, { key: "email", add: "Email-i", value: profile.contacts?.email },
        { key: "website", add: "Website-i", value: profile.contacts?.website },
        { key: "socials", add: "Rrjet social", value: socials.length, onAdd: () => set("contacts", { socials: [{ network: "instagram", url: "" }] }) }])}
    </section>

    <section className="panel section-pad profile-group" id="profile-location" aria-labelledby="profile-location-title">
      {head("location", "pin", "Vendndodhja", "Ku ju gjejnë klientët dhe si arrijnë.",
        [profile.location?.address, profile.location?.placeId, profile.location?.maps_url, profile.location?.lat !== undefined, profile.location?.directions].filter(Boolean).length, 5)}
      {field("location", "address", "Adresa", "Shto adresën", profile.location?.address, props => text(props, "text", "Rruga, numri, qyteti"))}
      {profile.location?.placeId || shown.has("placeId") ? <PlaceField value={profile.location?.placeId} onChange={placeId => set("location", { placeId })} /> : null}
      {field("location", "maps_url", "Lidhja Google Maps", "Shto lidhjen Google Maps", profile.location?.maps_url, props => text(props, "url", "https://maps.google.com/…"))}
      {profile.location?.lat !== undefined || shown.has("point") ? <div className="profile-row">
        <label className="form-label">Gjerësia<input className="field" inputMode="decimal" value={profile.location?.lat ?? ""} onChange={event => set("location", { lat: event.target.value === "" ? undefined : event.target.value as unknown as number })} /></label>
        <label className="form-label">Gjatësia<input className="field" inputMode="decimal" value={profile.location?.lng ?? ""} onChange={event => set("location", { lng: event.target.value === "" ? undefined : event.target.value as unknown as number })} /></label>
      </div> : null}
      {field("location", "directions", "Udhëzimet për mbërritjen", "Shto udhëzimet për mbërritjen", profile.location?.directions, props => area(props, 2), "p.sh. Hyrja nga rruga e pasme; parkim falas.")}
      {adds([{ key: "address", add: "Adresa", value: profile.location?.address }, { key: "placeId", add: "Qyteti", value: profile.location?.placeId }, { key: "maps_url", add: "Google Maps", value: profile.location?.maps_url },
        { key: "point", add: "Pika në hartë", value: profile.location?.lat !== undefined, onAdd: () => setShown(current => new Set(current).add("point")) },
        { key: "directions", add: "Udhëzimet për mbërritjen", value: profile.location?.directions }])}
    </section>

    <section className="panel section-pad profile-group" id="profile-hours" aria-labelledby="profile-hours-title">
      {head("hours", "clock", "Orari i hapjes", null, weekly.length || closed.length ? 1 : 0, 1)}
      <p className="muted-copy">Kur është i hapur biznesi. Orari i rezervimeve është veçmas, te Rezervimet → Orari. Një ditë “Pa caktuar” Agjenti e thotë si të panjohur, jo si mbyllur.{timezone ? ` ${timezoneLabel(timezone)}.` : ""}</p>
      <div className="profile-hours">
        {weekOrder.map(day => {
          const state = dayState(day);
          return <div key={day} className="profile-day">
            <span>{weekdays[day]}</span>
            <select className="field" aria-label={`${weekdays[day]}: gjendja`} value={state} onChange={event => setDay(day, event.target.value)}>
              <option value="unknown">Pa caktuar</option><option value="open">Hapur</option><option value="closed">Pushim</option>
            </select>
            <div className="profile-intervals">
              {weekly.map((item, index) => item.day !== day ? null : <span key={index} className="profile-interval">
                <TimeField label={`${weekdays[day]}: hapet`} value={item.open} onChange={open => setInterval(index, { open })} />
                <span aria-hidden="true">–</span>
                <TimeField label={`${weekdays[day]}: mbyllet`} value={item.close} onChange={close => setInterval(index, { close })} />
                {weekly.filter(other => other.day === day).length > 1 && <button type="button" className="profile-interval-remove" aria-label={`${weekdays[day]}: hiq intervalin`} onClick={() => setHours({ weekly: weekly.filter((_, i) => i !== index) })}><Icon name="close" size={14} /></button>}
              </span>)}
              {state === "open" && <button type="button" className="profile-interval-add" onClick={() => setHours({ weekly: [...weekly, { day, open: "14:00", close: "18:00" }] })}>＋ Interval</button>}
            </div>
          </div>;
        })}
      </div>
      <div className="form-label">Përjashtime (festa, ditë të veçanta)
        {exceptions.map((item, index) => <div key={index} className="profile-row">
          <input className="field" type="date" aria-label="Data" value={item.date} onChange={event => setHours({ exceptions: exceptions.map((other, i) => i === index ? { ...other, date: event.target.value } : other) })} />
          <select className="field" aria-label="Gjendja" value={item.closed ? "closed" : "open"} onChange={event => setHours({ exceptions: exceptions.map((other, i) => i === index ? (event.target.value === "closed" ? { date: other.date, closed: true, note: other.note } : { ...other, closed: false, open: other.open ?? "09:00", close: other.close ?? "13:00" }) : other) })}>
            <option value="closed">Mbyllur</option><option value="open">Orar i veçantë</option></select>
          {!item.closed && <><TimeField label="Hapet" value={item.open ?? ""} onChange={open => setHours({ exceptions: exceptions.map((other, i) => i === index ? { ...other, open } : other) })} />
            <TimeField label="Mbyllet" value={item.close ?? ""} onChange={close => setHours({ exceptions: exceptions.map((other, i) => i === index ? { ...other, close } : other) })} /></>}
          <button type="button" className="btn btn-ghost" onClick={() => setHours({ exceptions: exceptions.filter((_, i) => i !== index) })}>Hiq</button>
        </div>)}
        <button type="button" className="profile-add" onClick={() => setHours({ exceptions: [...exceptions, { date: "", closed: true } as HoursException] })}>＋ Shto një përjashtim</button>
      </div>
      {field("hours", "note", "Shënim për orarin", "Shto një shënim për orarin", profile.hours?.note, props => text(props, "text", "p.sh. Në gusht mbyllur të shtunën"))}
      {adds([{ key: "note", add: "Shënim për orarin", value: profile.hours?.note }])}
    </section>

    {/* The save bar appears only with something to save, floating at the bottom; otherwise a quiet note. */}
    {dirty ? <div className="profile-save">
      <p>Ke ndryshime të paruajtura. <span className="muted-copy">Ruaj i zbaton menjëherë dhe krijon një version që mund ta rikthesh.</span></p>
      <button className="btn btn-primary" type="submit">Ruaj</button>
    </div> : <p className="muted-copy profile-saved">Agjenti përdor këtë profil në përgjigjet e reja.</p>}
  </ActionForm>;
}

/** Every place of the list, for the city field's suggestions. */
const placeOptions = allPlaces().map(placeLabel);
/**
 * The business's city, chosen from the place list (a municipality's administrative unit, or a komuna of Kosovo or
 * North Macedonia): the delivery fees by destination count from it. What is typed counts only once it names one place.
 */
function PlaceField({ value, onChange }: { value: string | undefined; onChange: (placeId: string | undefined) => void }) {
  const known = placeById(value);
  const [typed, setTyped] = useState(known ? placeLabel(known) : "");
  const matches = typed.trim() ? placesNamed(typed) : [];
  return <label className="form-label profile-field" htmlFor="profile-placeId"><span className="profile-field-label"><Icon name="pin" size={15} />Qyteti</span>
    <input id="profile-placeId" className="field" list="profile-place-options" value={typed} placeholder="p.sh. Tiranë, Kashar, Prishtinë"
      onChange={event => { const next = event.target.value; setTyped(next); const found = next.trim() ? placesNamed(next) : [];
        onChange(found.length === 1 ? found[0].id : undefined); }} />
    <datalist id="profile-place-options">{placeOptions.map(label => <option key={label} value={label} />)}</datalist>
    <small className="muted-copy">{typed.trim() && matches.length !== 1 ? matches.length > 1 ? "Ky emër gjendet në disa bashki: zgjidh njërin nga lista." : "Zgjidh qytetin nga lista."
      : "Dërgesat nisen nga ky qytet: tarifat sipas vendit të klientit llogariten prej tij."}</small>
  </label>;
}

/** Every quarter hour of the day, written the same on every device ("09:00", not "9:00 AM"). */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);

/** A time of day in 24-hour form; a saved time off the quarter-hour grid stays selectable. */
function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const options = value && !QUARTERS.includes(value) ? [...QUARTERS, value].sort() : QUARTERS;
  return <select className="field profile-time" aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
    {!value && <option value="">--:--</option>}
    {options.map(time => <option key={time} value={time}>{time}</option>)}
  </select>;
}
