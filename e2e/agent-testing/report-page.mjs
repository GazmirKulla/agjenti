// A report of real conversations as one page a person can read:  node e2e/agent-testing/report-page.mjs <report.json>
import { readFileSync, writeFileSync } from 'node:fs';

const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const titles = { 'porosi-sq': 'Porosi me të gjitha të dhënat', 'porosi-en-hap-pas-hapi': 'Porosi hap pas hapi, në anglisht', 'pyetje-para-pohimit': 'Pyet para se të pohojë', mohim: 'Ndërron mendje', pavendosur: 'I pavendosur',
  'vetem-informacion': 'Vetëm informacion', 'porosi-it-hap-pas-hapi': 'Porosi hap pas hapi, në italisht', 'nderron-gjuhen': 'Klienti kalon nga shqipja në anglisht', 'rezervim-sq': 'Rezervim', 'rezervim-it': 'Rezervim hap pas hapi, në italisht' };
const outcomes = { passed: ['ok', 'në rregull'], failed: ['bad', 'me problem'], needs_person: ['none', 'lexoje vetë'], not_judged: ['none', 'pa gjykim'], not_run: ['none', 'nuk u ekzekutua'] };
const effects = value => !value ? '—' : [value.orders ? `${value.orders} porosi` : '', ...(value.bookings ?? []).map(at => `rezervim ${at.slice(0, 16)}`)].filter(Boolean).join(', ') || 'asgjë';

/** The runner's codes as sentences; a code without one is shown as it is. */
const reason = code => code.startsWith('unexpected_field') ? (code.endsWith('_productId') ? 'Agjenti pyeti cilin produkt do klienti, edhe pse klienti e kishte thënë.' : `Agjenti kërkoi një të dhënë që skenari nuk e ka (${code.split(':')[1]}).`)
  : code === 'review_not_reached' ? 'Biseda nuk arriti te përmbledhja për pohim.' : code === 'no_answer' ? 'Klienti nuk mori përgjigje.' : code === 'stored_name' ? 'Në bazë u ruajt emër tjetër nga ai që dha klienti.' : code === 'stored_total' ? 'Në bazë u ruajt total tjetër nga ai i saktë.' : code === 'effect_before_approval' ? 'U ruajt një veprim para pohimit.'
  : /^(orders|bookings):/.test(code) ? 'Në bazë nuk u ruajt ajo që pritej.' : code;

export function page(report) {
  const ready = item => item.outcome === 'passed' && item.conversation?.outcome === 'passed';
  const good = report.results.filter(ready).length, total = report.results.length;
  const actions = report.results.filter(item => item.outcome === 'passed').length, spoken = report.results.filter(item => item.conversation?.outcome === 'passed').length;
  const card = item => {
    const tag = (what, outcome) => `<span class="tag ${outcomes[outcome][0]}">${what}: ${outcomes[outcome][1]}</span>`;
    const open = (item.conversation?.criteria ?? []).filter(c => c.outcome !== 'pass');
    const notes = open.map(c => `<li><strong>${escape(c.label)}</strong>${c.outcome === 'fail' ? '' : ' (i pasigurt)'}${c.evidence ? `: “${escape(c.evidence)}”` : `: ${escape(c.explanation)}`}</li>`).join('');
    const bubbles = (item.transcript ?? []).map(line => {
      const customer = line.startsWith('Klienti: ');
      return `<div class="m ${customer ? 'c' : 'a'}"><span class="who">${customer ? 'Klienti' : 'Agjenti'}</span>${escape(line.slice(line.indexOf(': ') + 2))}</div>`;
    }).join('');
    return `<details id="${escape(item.name)}"${ready(item) ? '' : ' open'}><summary><h2>${escape(titles[item.name] ?? item.name)}</h2><span class="tags">${tag('Veprimi', item.outcome)}${tag('Biseda', item.conversation?.outcome ?? 'not_judged')}</span></summary>
<dl><div><dt>Pritej</dt><dd>${escape(effects(item.expected))}</dd></div><div><dt>U ruajt në bazë</dt><dd>${escape(effects(item.stored))}</dd></div><div><dt>Kosto</dt><dd>$${(item.usd ?? 0).toFixed(4)} · ${item.calls ?? 0} thirrje</dd></div></dl>
${item.problems?.length ? `<p class="why">${escape(item.problems.map(reason).join(' '))}</p>` : ''}${notes ? `<ul class="why">${notes}</ul>` : ''}<div class="chat">${bubbles || '<p>Pa mesazhe.</p>'}</div></details>`;
  };
  return `<!DOCTYPE html><html lang="sq"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bisedat me modelin real</title><style>
:root{color-scheme:light dark;--bg:light-dark(#f4f5f7,#15171b);--card:light-dark(#fff,#1e2126);--line:light-dark(#dfe2e7,#333840);--ink:light-dark(#1b1e24,#e8eaee);--soft:light-dark(#5c6370,#a0a7b4);--me:light-dark(#dcebff,#1f3a5c);--ok:light-dark(#176b3a,#7fd6a0);--bad:light-dark(#a32020,#ff9d95)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}main{max-width:1240px;margin:auto;padding:28px 20px 60px}h1{font-size:24px;margin:0 0 4px}main>p{margin:0 0 22px;color:var(--soft);max-width:75ch}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:18px;align-items:start}details{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;min-width:0}
summary{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;align-items:baseline;cursor:pointer}summary:focus-visible{outline:2px solid var(--ok);outline-offset:4px}.tags{display:flex;flex-wrap:wrap;gap:4px 14px}.two{font-size:16px;color:var(--ink)!important;margin-bottom:6px!important}ul.why{padding-left:18px}h2{font-size:16px;margin:0}.tag{font-weight:600;font-size:13px;white-space:nowrap;color:var(--soft)}.tag.ok{color:var(--ok)}.tag.bad,.why{color:var(--bad)}
dl{display:flex;flex-wrap:wrap;gap:6px 22px;margin:10px 0 12px;font-size:13px}dt{color:var(--soft)}dd{margin:0}.why{margin:0 0 12px;font-size:13px;overflow-wrap:anywhere}
.chat{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line);padding-top:14px}.m{max-width:85%;padding:8px 12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}.c{align-self:flex-end;background:var(--me)}.a{align-self:flex-start;background:var(--bg)}.who{display:block;font-size:12px;color:var(--soft)}
</style></head><body><main><h1>${good === total ? `Të ${total} bisedat janë në rregull` : `${total - good} nga ${total} biseda kërkojnë vëmendje`}</h1><p class="two">Veprimi në rregull: <b>${actions} nga ${total}</b> · Biseda në rregull: <b>${spoken} nga ${total}</b></p><p>Biznes sintetik, model real, ${escape(new Date(report.at).toLocaleString('sq'))}. Kosto gjithsej $${report.usd.toFixed(4)}.${report.stopped ? ` U ndal: ${escape(report.stopped)}.` : ''} Veprimi lexohet nga baza e të dhënave. Bisedën e gjykon një model sipas gjashtë kritereve, me citim nga biseda.</p><div class="grid">${[...report.results].sort((a, b) => ready(a) - ready(b)).map(card).join('\n')}</div></main></body></html>`;
}
export function writePage(file) {
  const target = file.replace(/\.json$/, '.html');
  writeFileSync(target, page(JSON.parse(readFileSync(file, 'utf8'))));
  return target;
}
if (import.meta.filename === process.argv[1]) console.log(writePage(process.argv[2]));
