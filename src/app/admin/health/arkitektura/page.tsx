import { redirect } from "next/navigation";
import { Fragment, type ReactNode } from "react";
import { PageHeading } from "@/components/dashboard/ui";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import {
  actionCounts, architectureAuditCommit, architectureAuditDate, auditActions, auditFigures, auditKeep, auditScores,
  auditStrengths, auditWeaknesses, averageScore, structuralMeasuredCommit, structuralMeasuredDate, structuralScore, weightedScore, type AuditPriority, type AuditStatus,
} from "@/lib/agent-report/architecture";
import { HealthTabs } from "../tabs";
import { Lanes, Note, Section, Status, Table } from "../plan-ui";
import s from "../health.module.css";
import c from "../aftesite/capabilities.module.css";
import local from "./architecture.module.css";

export const metadata = { title: "Arkitektura | Agjenti.app" };

const dateLabel = (date: string) => new Intl.DateTimeFormat("sq-AL", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Tirane" })
  .format(new Date(`${date}T12:00:00Z`));
const updated = dateLabel(architectureAuditDate);
const tier = (score: number) => score >= 7.5 ? c.hi : score >= 5 ? c.mid : c.lo;
const actionLabel: Record<AuditStatus, string> = { po: "E kryer", pjes: "Në punë", jo: "E pa nisur" };
const priorities: { id: AuditPriority; title: string; intro: string }[] = [
  { id: "P0", title: "P0 · Rrezik kritik", intro: "Para çdo funksionaliteti të ri." },
  { id: "P1", title: "P1 · Ndikim i lartë", intro: "Ndryshime strukturore, të bëra gradualisht pas testeve ekzistuese." },
  { id: "P2", title: "P2 · Mirëmbajtje", intro: "Kryesisht kur preket kodi përkatës." },
  { id: "P3", title: "P3 · Opsionale", intro: "Kur nevoja bëhet reale." },
];

/** Tekstet e raportit shënojnë kodin me `backticks`; këtu shfaqen si <code>. */
function Text({ children }: { children: string }) {
  return <>{children.split("`").map((part, i) => i % 2 ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>)}</>;
}
const list = (items: string[]): ReactNode[] => items.map(item => <Text key={item}>{item}</Text>);

/**
 * Platform Admin: auditimi i pavarur i arkitekturës, në gjuhë të thjeshtë. Të dhënat janë te
 * src/lib/agent-report/architecture.ts; raporti i plotë teknik te docs/audits/architecture-audit.md.
 */
export default async function ArchitecturePage() {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) redirect("/auth/continue");
  const overall = weightedScore();
  const structural = averageScore(structuralScore);
  const counts = actionCounts();
  const tiles = [
    { value: `${overall.toFixed(2)}/10`, label: "Nota e përgjithshme", hint: `Mesatarja me peshë e ${auditScores.length} fushave më poshtë.` },
    { value: `${structural.toFixed(1)}/10`, label: "Struktura e varësive", hint: "Vetëm nga grafiku i importeve, pa gjykuar sjelljen." },
    { value: `${counts.po}/${auditActions.length}`, label: "Plani i kryer", hint: `${counts.pjes} në punë, ${counts.jo} të pa nisura.` },
  ];

  return <div className={s.page}>
    <PageHeading eyebrow="PLATFORMA" title="Shëndeti i Agjentit"
      description={`Auditim i pavarur i kodit: arkitektura, varësitë, Agjenti, testet dhe siguria. Kryer më ${updated} mbi commit-in ${architectureAuditCommit}.`} />
    <HealthTabs current="arkitektura" />

    <div className={c.tiles}>
      {tiles.map(t => <section key={t.label} className="panel section-pad">
        <span className={s.heroValue}>{t.value}</span>
        <h2 className={c.tileLabel}>{t.label}</h2>
        <p className="muted-copy">{t.hint}</p>
      </section>)}
    </div>

    <Section id="permbledhja" title="Në pak fjalë">
      <div className={c.method}>
        <p><strong>Themeli është i shëndoshë.</strong> Agjenti nuk e lë modelin të vendosë: modeli lexon mesazhin, kodi vendos, dhe çdo veprim real mbrohet nga përsëritjet dhe gabimet e rrjetit. Kjo është mbi nivelin e zakonshëm të agjentëve me AI.</p>
        <p><strong>Problemi është lidhja mes pjesëve.</strong> Dosjet duken si module të ndara, por në të vërtetë varen pothuajse të gjitha nga njëra-tjetra. Çdo funksionalitet i ri bëhet pak më i shtrenjtë dhe më i rrezikshëm se i mëparshmi.</p>
        <p><strong>Nuk duhet rindërtim.</strong> Duhen disa ndryshime të synuara, të bëra gradualisht: testet si portë publikimi, kufij modulesh të kontrolluar automatikisht, ndarja e koordinatorit të bisedës dhe një pikë e vetme për thirrjet e modelit.</p>
      </div>
    </Section>

    <Section id="forte-dobet" title="Më e forta dhe më e dobëta">
      <Lanes lanes={[
        { title: "Tre vendimet më të forta", tone: "success", items: list(auditStrengths) },
        { title: "Tre dobësitë kryesore", tone: "warning", items: list(auditWeaknesses) },
      ]} />
    </Section>

    <Section id="notat" title="Notat sipas fushave" intro="Nga 0 në 10, vlerësuar nga kodi, grafiku i varësive dhe kontrollet e ekzekutuara. Hap një fushë për të parë pse mori atë notë dhe çfarë duhet për 9.">
      <div className={c.modules}>
        {auditScores.map(a => <details key={a.area} className={c.module}>
          <summary>
            <strong>{a.area}</strong>
            <span className={c.bar} aria-hidden="true"><i className={tier(a.score)} style={{ width: `${a.score * 10}%` }} /></span>
            <span className={c.pct}>{a.score}</span>
            <small>pesha {Math.round(a.weight * 100)}% · besueshmëria {a.confidence}</small>
          </summary>
          <div className={`${c.method} ${local.detail}`}>
            <p><Text>{a.summary}</Text></p>
            <Lanes lanes={[
              { title: "Çfarë është mirë", tone: "success", items: list(a.good) },
              { title: "Pse humbi pikë", tone: "warning", items: list(a.bad) },
            ]} />
            <p><strong>Për 9/10:</strong> <Text>{a.toNine}</Text></p>
          </div>
        </details>)}
      </div>
    </Section>

    <Section id="plani" title="Çfarë rregullojmë, me radhë" intro="Kur një pikë përfundon, gjendja ndryshon te src/lib/agent-report/architecture.ts në të njëjtin ndryshim.">
      {priorities.map(p => {
        const rows = auditActions.filter(a => a.priority === p.id);
        if (!rows.length) return null;
        return <Fragment key={p.id}>
          <h3 className={local.priority}>{p.title}</h3>
          <p className="muted-copy">{p.intro}</p>
          <Table head={["", "Problemi", "Zgjidhja", "Përpjekja", "Kur", "Gjendja"]} rows={rows.map(a => [
            <strong key="t">{a.id} · {a.title}</strong>, <Text key="p">{a.problem}</Text>, <Text key="z">{a.solution}</Text>, a.effort, a.when,
            <Status key="s" status={a.status} label={actionLabel[a.status]} />,
          ])} />
        </Fragment>;
      })}
    </Section>

    <Section id="mos" title="Çfarë nuk ndryshojmë" intro="Pjesë që auditimi i gjykoi të mira. Kompleksiteti i tyre është i natyrshëm dhe janë të testuara.">
      <ul className={c.list}>{auditKeep.map(item => <li key={item}><Text>{item}</Text></li>)}</ul>
    </Section>

    <Section id="struktura" title="Si u llogarit nota e strukturës" intro={`Nota nga grafiku i importeve vetëm, rimatur më ${dateLabel(structuralMeasuredDate)} mbi commit-in ${structuralMeasuredCommit} me skriptet e auditimit. Notat e fushave ndryshojnë vetëm me një auditim të ri.`}>
      <Table head={["Aspekti", "Nota", "Evidenca"]} rows={structuralScore.map(x => [<strong key="a">{x.aspect}</strong>, `${x.score}/10`, <Text key="e">{x.evidence}</Text>])} />
      <Note title="Pse “0 rrethe” nuk mjafton">Asnjë skedar nuk importon veten në rreth, por modulet po: ndryshimi i një skedari bazë arrin te gati dy të tretat e kodit. Kontrolli ekzistues i varësive mat vetëm skedarët.</Note>
    </Section>

    <Section id="numrat" title="Numrat kryesorë">
      <Table head={["Matja", "Vlera"]} rows={auditFigures.map(([k, v]) => [<strong key="k">{k}</strong>, v])} />
    </Section>

    <Section id="metoda" title="Metoda dhe kufizimet">
      <div className={c.method}>
        <p><strong>Çfarë u bë.</strong> Grafiku i varësive u rigjenerua me dependency-cruiser dhe u analizua në nivel skedari, moduli dhe shtrese. Kodi i Agjentit u lexua nga webhook-u te përgjigjja. U ekzekutuan testet unit (pa çelësa), <code>tsc</code>, ESLint dhe kontrolli i varësive.</p>
        <p><strong>Çfarë nuk u bë.</strong> Testet e2e, provat me modelin real, <code>next build</code> dhe matja e mbulimit. Funksionet SQL u lexuan pjesërisht dhe 84 route-at u kontrolluan me mostër. Në prodhim u bë vetëm një lexim i metadatave të databazës, pa rreshta biznesi.</p>
        <p><strong>Raporti i plotë.</strong> Tabelat, diagramet dhe numrat e makinës janë te <code>docs/audits/architecture-audit.md</code> dhe <code>docs/audits/architecture/</code>.</p>
      </div>
    </Section>
  </div>;
}
