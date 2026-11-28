import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeading } from "@/components/dashboard/ui";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { HealthTabs } from "../tabs";
import { Lanes, Note, Phases, Section, Status, Table, type Phase, type PlanStatus } from "../plan-ui";
import s from "../health.module.css";
import m from "../mesimi/learning.module.css";

export const metadata = { title: "Diçka shkoi keq | Agjenti.app" };

/** What the live tests at Filiz Store on 28 November showed, and whether anything recorded it. */
const missed: [string, ReactNode, PlanStatus, ReactNode][] = [
  ["Çmimi i përsëritur", "Përmbledhja e orarit: “me çmim 20 EUR. Konsulense per femije — 20 EUR”", "jo", "Përgjigjja u dërgua me sukses: nuk ka kod gabimi"],
  ["Fjali teknike te klienti", "“nuk është dërguar ende te një shërbim i jashtëm” pas porosisë #1002", "jo", "Teksti nuk ruhet te Shëndeti"],
  ["Pyetje e dyfishtë", "“shkruani adresën… Cila është adresa…?” në të njëjtin mesazh", "jo", "Përgjigjja u dërgua me sukses"],
  ["Të dhëna që nuk duhen", "Qyteti dhe adresa për një PDF, pa email-in ku dërgohet", "jo", "Procesi mbaroi si duhet sipas cilësimit"],
  ["Konfirmim i refuzuar", "Një “Po” dështoi në 20:45 dhe kaloi më pas", "pjes", <>Kodi ruhet tani si <code>customer.understanding</code>, por pa mesazhin dhe gjendjen</>],
  ["Log-et e serverit", "Kontejneri i vjetër me log-et e 20:45 u zëvendësua nga publikimi tjetër", "jo", "Log-et e Coolify-t fshihen me çdo publikim"],
];

const snapshot: [string, ReactNode][] = [
  ["Mesazhet", "Mesazhi i klientit ose i pronarit, përgjigjja, dhe disa kthesa para tyre"],
  ["Gjendja e procesit", <>Snapshot-i i <code>conversation_states</code> në atë çast: proceset, faktet, përmbledhjet në pritje</>],
  ["Ngjarjet e Shëndetit", <>Ngjarjet e kthesës me kodet: <code>customer.understanding</code>, <code>customer.training</code>, dalja e aftësisë</>],
  ["Referencat", "ID e kthesës (job, kërkesa e Asistentit), biseda, biznesi"],
  ["Versioni", "Commit-i i publikimit dhe modeli që u përgjigj"],
  ["Gjykimi i pronarit", "Kategoria e zgjedhur dhe “Çfarë prisje?”"],
];

const parts: [string, ReactNode][] = [
  ["Tabela", <><code>improvement_reports</code>: biznesi, raportuesi, burimi (<code>assistant</code> | <code>customer_agent</code>), biseda, kthesa, kategoria, shënimi, <code>snapshot jsonb</code>, versioni, modeli, statusi, commit-i i rregullimit, <code>expires_at</code></>],
  ["Mbledhja", "Server action që lexon kthesën nga databaza. Shfletuesi dërgon vetëm referencën dhe shënimin, ndaj nuk mund të dërgojë të dhëna të sajuara"],
  ["Autorizimi", "Raportojnë vetëm anëtarët e biznesit, për bisedat e biznesit të tyre; lexon vetëm Platform Admin (RLS sipas biznesit)"],
  ["Versioni", "Variabël mjedisi me commit-in, e vendosur nga Coolify gjatë build-it"],
  ["Ndjekja", <>Çdo raportim regjistrohet si ngjarje me kod te <code>src/lib/tracking</code>; testi i mbulimit e kërkon</>],
  ["Pamja", "Lista dhe faqja e raportit këtu te Shëndeti, pranë faqes së dështimeve"],
];

const phases: Phase[] = [
  { label: "Faza 1", title: "Butoni te Asistenti", area: "Asistenti + Shëndeti", changes: [
    "Butoni “Diçka shkoi keq” te çdo përgjigje e Asistentit, me kategori dhe “Çfarë prisje?”.",
    "Ruhen mesazhi, përgjigjja, ngjarjet e kthesës, versioni dhe modeli.",
    "Lista “Kërkesa për përmirësim” këtu, me status: e re, në shqyrtim, e rregulluar, nuk është gabim.",
  ], accept: [
    "Pronari raporton me dy klikime dhe sheh “U dërgua”.",
    "Një pronar tjetër nuk sheh dot raportin dhe nuk raporton dot për biseda që nuk i përkasin.",
  ] },
  { label: "Faza 2", title: "Butoni te Inbox", area: "Inbox", changes: [
    "I njëjti buton te përgjigjet e agjentit të klientit në Inbox.",
    "Ruhet edhe snapshot-i i procesit në çastin e raportimit.",
  ], accept: ["Platform Admin sheh mesazhet, gjendjen, kodet dhe versionin pa i kërkuar në log-e."] },
  { label: "Faza 3", title: "Riprodhimi me një klik", area: "Shëndeti", changes: [
    "Kthesa riprodhohet e izoluar nga snapshot-i (Chat Lab), pa veprime reale.",
    "Lidhja me commit-in e rregullimit dhe me raportin “Aftësitë e Agjentit”: një problem i vërtetuar ul vlerësimin.",
    "Pronari njoftohet “U rregullua” kur kërkesa mbyllet.",
  ] },
];

/**
 * Platform Admin: the plan for owner-reported problems ("Diçka shkoi keq"), 28 November 2026, after the live tests at
 * Filiz Store. A written plan, not live data: change it here when the plan changes or a phase ships.
 */
export default async function ReportingPlanPage() {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");

  return <div className={s.page}>
    <PageHeading eyebrow="PLATFORMA" title="Shëndeti i Agjentit"
      description="Plan përmirësimi, 28 nëntor 2026, pas provave live te Filiz Store. Asgjë nga ky plan nuk është ndërtuar ende." />
    <HealthTabs current="raportimi" />

    <section className={`panel section-pad ${m.section}`}>
      <h2 className={m.title}>Diçka shkoi keq</h2>
      <p className="muted-copy">Pronari e sheh i pari kur Agjenti ose Asistenti përgjigjet keq. Me një klik e raporton, dhe në atë çast ruhet gjithçka që duhet për ta riprodhuar kthesën: mesazhet, gjendja e procesit, kodet e Shëndetit, versioni dhe modeli. Raporti vjen këtu si kërkesë për përmirësim.</p>
      <Note title="Pse nuk mjafton Shëndeti">Shëndeti regjistron vetëm kode, pa tekst, dhe kap vetëm gabimet që serveri i njeh. Gabimet ku gjithçka “kaloi” por përgjigjja ishte e keqe nuk dalin, log-et e serverit fshihen me çdo publikim, dhe gjurma e plotë e kthesës nuk ruhet live.</Note>
    </section>

    <Section id="humbi" title="Çfarë humbi më 28 nëntor" intro="Provat live te Filiz Store me miqail.berberi dhe agjenti.test. Secila gjetje u pa nga pronari në bisedë, jo nga Shëndeti.">
      <Table head={["Gjetja", "Ku u pa", "Te Shëndeti", "Pse"]} rows={missed.map(([finding, where, status, why]) => [<strong key="f">{finding}</strong>, where, <Status key="s" status={status} />, why])} />
    </Section>

    <Section id="si" title="Si funksionon">
      <div className={m.chat}>
        <div className={`${m.msg} ${m.assistant}`}><span>Asistenti</span>
          <p>Porosia #1002 u regjistrua. Ajo është ruajtur në sistem, por nuk është dërguar ende te një shërbim i jashtëm.</p>
          <div className={m.card}><b>Diçka shkoi keq</b>Përgjigje e gabuar · Pyeti sërish · Nuk e kreu veprimin · Tjetër<small>Çfarë prisje? “Klienti nuk duhet të lexojë për shërbime të jashtme.”</small></div>
        </div>
        <div className={`${m.msg} ${m.owner}`}><span>Pronari</span>Dërgo</div>
      </div>
      <Lanes lanes={[
        { title: "Pronari", tone: "accent", items: ["Butoni te çdo përgjigje e Asistentit dhe te Inbox", "Kategori e shpejtë dhe “Çfarë prisje?”", "Konfirmimi “U dërgua”, pastaj “U rregullua”"] },
        { title: "Ruhet në atë çast", tone: "success", items: ["Mesazhet e kthesës", "Gjendja e procesit", "Kodet e Shëndetit", "Versioni dhe modeli"] },
        { title: "Platform Admin", tone: "warning", items: ["Radha “Kërkesa për përmirësim”", "Riprodhimi i kthesës pa veprime reale", "Commit-i i rregullimit dhe raporti i aftësive"] },
      ]} />
      <p className="muted-copy">Kategoritë janë etiketa të ndërfaqes, jo logjikë që interpreton mesazhet. Raportimi nuk ndryshon bisedën dhe nuk e ndal Agjentin.</p>
    </Section>

    <Section id="ruhet" title="Çfarë ruhet në raport">
      <Table head={["Pjesa", "Çfarë përmban"]} rows={snapshot.map(([part, content]) => [<strong key="p">{part}</strong>, content])} />
    </Section>

    <Section id="privatesia" title="Privatësia">
      <div className={m.menus}>
        <div className={m.menu}><h3>Ruhet</h3><ul>{["Teksti, vetëm kur pronari zgjedh ta dërgojë raportin", "Vetëm për Platform Admin, i izoluar sipas biznesit", "Me afat (p.sh. 90 ditë); pastaj mbeten vetëm kodet", "Snapshot-i që ruhet tashmë te conversation_states"].map(i => <li key={i}>{i}</li>)}</ul></div>
        <div className={m.menu}><h3>Nuk ruhet</h3><ul>{["Tekst në gjurmimin e zakonshëm (rregulli i AGENTS.md mbetet)", "Sekrete, token-a, kredenciale", "Dërgim te shërbime të jashtme", "Raportim nga klientët fundorë"].map(i => <li key={i}>{i}</li>)}</ul></div>
      </div>
    </Section>

    <Section id="pjeset" title="Pjesët teknike">
      <Table head={["Pjesa", "Si"]} rows={parts.map(([part, how]) => [<strong key="p">{part}</strong>, how])} />
    </Section>

    <Section id="fazat" title="Fazat" intro="Fillojmë me Asistentin, sepse pronari e përdor çdo ditë. Secila fazë del më vete dhe provohet para se të nisë tjetra.">
      <Phases phases={phases} />
    </Section>

    <Section id="jashte" title="Çfarë nuk përfshihet">
      <Lanes lanes={[
        { title: "Jo në këtë plan", tone: "warning", items: ["Ndreqja automatike ose dërgimi i raportit te një model për ta rregulluar vetë", "Raportimi nga klientët fundorë", "Ruajtja e gjurmëve të plota për çdo kthesë (kosto dhe privatësi, më vete)"] },
      ]} />
    </Section>

    <p className={m.footer}>Plan i nxjerrë nga provat live më 28 nëntor 2026 dhe nga leximi i <code>src/lib/tracking</code>, <code>src/lib/orchestration/conversation.ts</code>, <code>src/lib/conversation-training/compare.ts</code> (<code>recordTestFeedback</code>, vetëm për provat e trajnimit), <code>src/components/business-assistant</code>, <code>src/components/dashboard/inbox-workspace.tsx</code> dhe faqes së dështimeve te Shëndeti.</p>
  </div>;
}
