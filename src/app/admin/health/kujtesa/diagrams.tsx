/** The two drawings of the Kujtesa assessment: how a turn's context is gathered today, and the proposed flow. */
const edge = "var(--line-strong)", accent = "var(--accent)", accentSoft = "var(--accent-soft)", ink = "var(--ink)", quiet = "var(--ink-muted)", tint = "var(--surface)";

function Box({ x, y, w, h, main, dashed }: { x: number; y: number; w: number; h: number; main?: boolean; dashed?: boolean }) {
  return <rect x={x} y={y} width={w} height={h} rx="8" fill={main ? accentSoft : dashed ? tint : "none"} stroke={main ? accent : edge}
    strokeWidth={main ? 2 : 1.25} strokeDasharray={dashed ? "4 4" : undefined} />;
}
function Label({ x, y, name, lines, main }: { x: number; y: number; name: string; lines: string[]; main?: boolean }) {
  return <>
    <text x={x} y={y} fontWeight="600" fill={ink}>{name}</text>
    {lines.map((line, i) => <text key={line} x={x} y={y + 18 + 16 * i} fontSize="11.5" fill={main ? ink : quiet}>{line}</text>)}
  </>;
}
const Arrow = ({ id }: { id: string }) => <marker id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
  <path d="M0 0L10 5L0 10z" fill={edge} />
</marker>;

const sources: [number, string, string][] = [
  [64, "Udhëzimet", "tekst i plotë, 3 250 shkronja"],
  [130, "Komunikimi", "gjuha, toni, gjatësia"],
  [196, "Njohuritë", "deri në 30 të plota, pa zgjedhje"],
  [262, "Produktet dhe shërbimet", "deri në 20 të plota"],
  [328, "Profili dhe procesi", "të plota"],
  [394, "Mësimet", "16 rregulla dhe 6 shembuj"],
  [460, "Dokumentet dhe prospect", "katalogë, profil Instagram"],
];

/** Today: seven sources become one context, sent whole to both model calls. */
export function ContextToday() {
  return <svg viewBox="0 0 760 540" role="img" aria-label="Sot i njëjti context shkon dy herë te modeli" fontSize="13">
    <defs><Arrow id="today-arrow" /></defs>
    <text x="24" y="34" fontSize="15" fontWeight="600" fill={ink}>Sot i njëjti context shkon dy herë te modeli, udhëzimet pranë dokumenteve</text>
    <g fill="none" stroke={edge} strokeWidth="1.25">
      {sources.map(([y]) => <path key={y} d={`M244 ${y + 28}L300 294`} />)}
      <path d="M468 294L500 186" markerEnd="url(#today-arrow)" />
      <path d="M468 294L500 374" markerEnd="url(#today-arrow)" />
    </g>
    {sources.map(([y, name, line]) => <g key={name}><Box x={24} y={y} w={220} h={56} /><Label x={40} y={y + 24} name={name} lines={[line]} /></g>)}
    <Box x={300} y={262} w={168} h={64} />
    <text x="384" y="290" textAnchor="middle" fontWeight="600" fill={ink}>context</text>
    <text x="384" y="308" textAnchor="middle" fontSize="11.5" fill={quiet}>një objekt i vetëm</text>
    <Box x={500} y={150} w={236} h={72} />
    <Label x={516} y={174} name="Kuptimi i mesazhit" lines={["merr gjithë context-in", "si businessContext"]} />
    <Box x={500} y={330} w={236} h={88} main />
    <Label x={516} y={354} name="Përgjigjja" lines={["instruksione: komunikimi, mësimet", "input: business = gjithë context", "udhëzimet pranë dokumenteve"]} main />
  </svg>;
}

/** Proposed: the owner teaches in words, the server stores by authority, a turn reads by channel. */
export function MemoryFlow() {
  const bus = [116, 204, 276, 348];
  return <svg viewBox="0 0 760 564" role="img" aria-label="Pronari mëson me fjalë, serveri e ruan sipas autoritetit" fontSize="13">
    <defs><Arrow id="flow-arrow" /></defs>
    <text x="24" y="30" fontSize="15" fontWeight="600" fill={ink}>Pronari mëson me fjalë; serveri e ruan sipas autoritetit</text>
    <text x="24" y="60" fontSize="11.5" fontWeight="600" fill={quiet}>SHKRIMI</text>
    <text x="248" y="60" fontSize="11.5" fontWeight="600" fill={quiet}>RUAJTJA</text>
    <g fill="none" stroke={edge} strokeWidth="1.25">
      <path d="M124 128V148" markerEnd="url(#flow-arrow)" />
      <path d="M124 204V224" markerEnd="url(#flow-arrow)" />
      <path d="M124 296V316" markerEnd="url(#flow-arrow)" />
      <path d="M124 420V372" markerEnd="url(#flow-arrow)" />
      <path d="M224 344H236V116" />
      {bus.map(y => <path key={y} d={`M236 ${y}H248`} markerEnd="url(#flow-arrow)" />)}
      {bus.map(y => <path key={`r${y}`} d={`M448 ${y}H488`} markerEnd="url(#flow-arrow)" />)}
      <path d="M448 456H462V424H488" markerEnd="url(#flow-arrow)" />
      <path d="M604 452V468" markerEnd="url(#flow-arrow)" />
    </g>
    <Box x={24} y={72} w={200} h={56} /><Label x={40} y={96} name="Pronari te Asistenti" lines={["me fjalë të lira"]} />
    <Box x={24} y={148} w={200} h={56} /><Label x={40} y={172} name="Leximi i modelit" lines={["lloji, objekti, citimi"]} />
    <Box x={24} y={224} w={200} h={72} /><Label x={40} y={248} name="Serveri vërteton" lines={["kandidatët, skema,", "revizioni, konfliktet"]} />
    <Box x={24} y={316} w={200} h={56} main /><Label x={40} y={340} name="Pronari konfirmon" lines={["me diff, një klik"]} main />
    <Box x={24} y={420} w={200} h={72} /><Label x={40} y={444} name="Burimet e jashtme" lines={["website, Instagram, bisedat", "vetëm propozime, kurrë rregulla"]} />
    <Box x={248} y={72} w={200} h={88} /><Label x={264} y={96} name="Cilësimet" lines={["profili, komunikimi,", "sjellja, procesi", "i zbaton serveri"]} />
    <Box x={248} y={176} w={200} h={56} /><Label x={264} y={200} name="Rregullat" lines={["memory_items, kind = rule"]} />
    <Box x={248} y={248} w={200} h={56} /><Label x={264} y={272} name="Stili" lines={["mësimet dhe shembujt"]} />
    <Box x={248} y={320} w={200} h={56} /><Label x={264} y={344} name="Faktet" lines={["memory_items, kind = fact"]} />
    <Box x={248} y={420} w={200} h={72} dashed /><Label x={264} y={444} name="Të dhënat operative" lines={["produktet, shërbimet,", "porositë: pa kopje"]} />
    <rect x="472" y="64" width="264" height="476" rx="8" fill="none" stroke={edge} strokeWidth="1.25" />
    <text x="488" y="88" fontSize="11.5" fontWeight="600" fill={quiet}>NJË KTHESË E AGJENTIT</text>
    <Box x={488} y={96} w={232} h={196} /><Label x={504} y={120} name="Instruksione" lines={["kontrata, komunikimi, stili,", "rregullat aktive tani", "deri në 1 500 tokenë"]} />
    <Box x={488} y={308} w={232} h={72} /><Label x={504} y={332} name="Input si të dhëna" lines={["faktet sipas pyetjes,", "dokumentet, profili"]} />
    <Box x={488} y={396} w={232} h={56} /><Label x={504} y={420} name="Lexime të serverit" lines={["çmimet, oraret, gjendja"]} />
    <Box x={488} y={468} w={232} h={56} main /><Label x={504} y={492} name="Agjenti përgjigjet" lines={["rregullat fitojnë mbi faktet"]} main />
  </svg>;
}
