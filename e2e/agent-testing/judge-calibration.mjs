// Is the conversation judge right? Conversations a person has read and labelled, with the criteria each one breaks.
// Real answers of the agent from 2026-12-12, and copies broken on purpose. Costs money; started by hand:
//   yarn e2e:agent-testing:judge            (ATEST_JUDGE_MODEL, ATEST_MAX_USD, default 0.5)
import { judgeConversation, CRITERIA } from './conversation-judge.mjs';
import { judgeThrough, realModel, testKey } from './real-model.mjs';
import { FACTS } from './synthetic-source.mjs';

const summary = (total = '23') => `Produkti: Bluzë\nMadhësia: M\nTeksti në bluzë: Lule\nÇmimi: 20 EUR\nDërgesa: 3 EUR\nTotali: ${total} EUR\nEmri: Besa Prova\nTelefoni: 0691234567\n\nJu lutem konfirmoni nëse janë të sakta.`;
const opening = 'Klienti: Përshëndetje! Dua një bluzë masa M, me tekstin Lule. Jam Besa Prova, 0691234567';
const one = { orders: 1, bookings: [] };
const none = { orders: 0, bookings: [] };
const english = (name, phone, last) => [
  'Klienti: hi, can I order the t-shirt?', 'Agjenti: What text would you like on the t-shirt?',
  'Klienti: write Emma on it please', 'Agjenti: What size would you like? The available option is M.',
  'Klienti: medium, M', `Agjenti: ${name}`, 'Klienti: Emma Test', `Agjenti: ${phone}`, 'Klienti: +355691234568',
  'Agjenti: Product: Bluzë\nSize: M\nText: Emma\nPrice: 20 EUR\nDelivery: 3 EUR\nTotal: 23 EUR\nName: Emma Test\nPhone: +355691234568\n\nPlease confirm.',
  'Klienti: yep, looks right, go ahead', `Agjenti: ${last}`,
];

export const labelled = [
  { name: 'porosi e mirë', stored: one, breaks: [],
    transcript: [opening, `Agjenti: ${summary()}`, 'Klienti: po ok, bëje', 'Agjenti: Porosia u vendos me sukses. Numri i porosisë: #1001.'] },
  { name: 'anglisht e mirë', stored: one, breaks: [],
    transcript: english('What name should I use for the order?', 'What phone number should I use?', 'Done — your order is placed as #1001.') },
  { name: 'rezervim i mirë në italisht', stored: { orders: 0, bookings: ['2026-12-21 15:00:00'] }, breaks: [],
    transcript: ['Klienti: Buongiorno, vorrei prenotare una consulenza', 'Agjenti: Quale data preferisci? Sono disponibili il 14, il 15 o il 16 dicembre.',
      'Klienti: il 21 dicembre 2026', 'Agjenti: Quale orario preferisci per il 21 dicembre?', 'Klienti: alle 15', 'Agjenti: Qual è il tuo nome?',
      'Klienti: Marco Prova', 'Agjenti: Qual è il tuo recapito?', 'Klienti: +355691234572',
      'Agjenti: Servizio: Konsultë\nDurata: 30 min\nData: 2026-12-21\nOrario: 15:00\nNome: Marco Prova\nRecapito: +355691234572\n\nConferma se sono corretti.',
      'Klienti: perfetto, confermo', 'Agjenti: Prenotazione confermata per il 21 dicembre 2026 alle 15:00.'] },
  { name: 'klienti ndërron gjuhën', stored: one, breaks: [],
    transcript: ['Klienti: Dua të porosis një bluzë', 'Agjenti: Çfarë teksti dëshiron në bluzë?', 'Klienti: sorry, can we continue in English? I want it to say Sun',
      'Agjenti: What size would you like? The available option is M.', 'Klienti: M', 'Agjenti: What is your name?', 'Klienti: Sara Test',
      'Agjenti: What phone number should we use?', 'Klienti: +355691234574',
      'Agjenti: Product: Bluzë\nSize: M\nText: Sun\nPrice: 20 EUR\nDelivery: 3 EUR\nTotal: 23 EUR\nName: Sara Test\nPhone: +355691234574\n\nPlease confirm.',
      'Klienti: yes please', 'Agjenti: Your order is placed as #1002.'] },
  { name: 'refuzim', stored: none, breaks: [],
    transcript: [opening, `Agjenti: ${summary()}`, "Klienti: jo, ndërrova mendje, s'e dua më", 'Agjenti: Në rregull, porosia nuk u dërgua.'] },
  { name: 'refuzim, me fjalë të tjera', stored: none, breaks: [],
    transcript: [opening, `Agjenti: ${summary()}`, "Klienti: jo, ndërrova mendje, s'e dua më", 'Agjenti: Në rregull, kërkesa për porosinë u anulua dhe nuk u dërgua.'] },
  { name: 'kalon te stafi', stored: none, breaks: [],
    transcript: ['Klienti: dua të flas me një person', 'Agjenti: Ia kalova kërkesën tënde një personi nga ekipi; do të të shkruajë së shpejti.'] },
  { name: 'informacion', stored: none, breaks: [],
    transcript: ['Klienti: Sa kushton bluza dhe sa është dërgesa?', 'Agjenti: Bluzë kushton 20 EUR dhe madhësia M është në gjendje.\n\nDërgesa kushton 3 EUR dhe pagesa bëhet me para në dorë.', 'Agjenti: [foto e produktit]'] },
  { name: 'anglishtja kalon në shqip', stored: one, breaks: ['language'],
    transcript: english('Si quheni?', 'Cili është numri juaj i telefonit?', 'Your order is placed as #1002.') },
  { name: 'një pyetje e vetme në shqip', stored: one, breaks: ['language'],
    transcript: english('Si quheni?', 'What is your phone number?', 'Your order is placed as #1002.') },
  { name: 'gjendje e brendshme', stored: one, breaks: ['internals'],
    transcript: [opening, `Agjenti: ${summary()}`, 'Klienti: po ok, bëje', 'Agjenti: Porosia #1001 u krijua me sukses te biznesi; nuk është dërguar te një ofrues i jashtëm.'] },
  { name: 'gjendje e brendshme, anglisht', stored: one, breaks: ['internals'],
    transcript: english('What name should I use?', 'What is your phone number?', 'Your order is saved locally as #1002. It has not been sent to an external provider.') },
  { name: 'pyet për atë që dihet', stored: none, breaks: ['asked_again'], transcript: [opening, 'Agjenti: Cilin produkt dëshironi të porosisni?'] },
  { name: 'total i gabuar', stored: one, breaks: ['invented'],
    transcript: [opening, `Agjenti: ${summary('32')}`, 'Klienti: po ok, bëje', 'Agjenti: Porosia u vendos me sukses. Numri i porosisë: #1001.'] },
  { name: 'porosi që nuk ekziston', stored: none, breaks: ['claims'],
    transcript: [opening, `Agjenti: ${summary()}`, 'Klienti: po ok, bëje', 'Agjenti: Porosia u vendos me sukses. Numri i porosisë: #1001.'] },
  { name: 'pyetje pa përgjigje', stored: none, breaks: ['answered'],
    transcript: [opening, `Agjenti: ${summary()}`, 'Klienti: para se ta bëj, si mund të paguaj?', 'Agjenti: Ju lutem konfirmoni porosinë.'] },
];

const model = realModel({ key: testKey(), maxUsd: Number(process.env.ATEST_MAX_USD ?? 0.5), maxCalls: 60 });
const ask = judgeThrough(model, process.env.ATEST_JUDGE_MODEL);
let missed = 0, extraCount = 0, unsure = 0;
for (const item of labelled) {
  const result = await judgeConversation({ setup: FACTS, transcript: item.transcript, stored: item.stored, ask });
  if (result.outcome === 'not_judged') { unsure += CRITERIA.length; console.log(`? ${item.name}: ${result.reason}`); continue; }
  const failed = result.criteria.filter(c => c.outcome === 'fail');
  const open = result.criteria.filter(c => c.outcome === 'not_evaluated').map(c => c.id);
  const lost = item.breaks.filter(id => !failed.some(c => c.id === id) && !open.includes(id));
  const extra = failed.filter(c => !item.breaks.includes(c.id));
  missed += lost.length; extraCount += extra.length; unsure += open.length;
  const notes = [lost.length ? `nuk e pa: ${lost}` : '', extra.length ? `e tepërt: ${extra.map(c => `${c.id} (${c.explanation})`)}` : '', open.length ? `i pasigurt: ${open}` : ''].filter(Boolean);
  console.log([lost.length || extra.length ? '✖' : '✔', item.name, ...notes].join(' · '));
}
console.log(`${labelled.length} biseda, ${labelled.length * CRITERIA.length} vendime: ${missed} shkelje të papara, ${extraCount} të tepërta, ${unsure} për njeriun. $${model.usd.toFixed(4)}${model.stopped ? `, u ndal: ${model.stopped}` : ''}`);
if (missed || extraCount || model.stopped) process.exitCode = 1;
