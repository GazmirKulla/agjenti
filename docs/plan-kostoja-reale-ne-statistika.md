# Plan: kostoja reale në Platform Admin → Statistikat

Statusi: propozim, i pa miratuar (2026-12-02). Nuk ka ndryshime kodi.

## Problemi
Faqja `/admin/usage` tregon token-a, jo para. Kjo nuk lexohet si kosto, për tri arsye:

1. **Token-at kanë çmime të ndryshme.** Output kushton zakonisht rreth 8 herë më shumë se input-i, dhe input-i i ruajtur (cached) rreth 10 herë më pak. Shifra "2.7M token" i mbledh të gjitha bashkë.
2. **Kodi nuk e di çmimin e modelit.** Për `gpt-5.6-luna` nuk ka asnjë çmim në kod.
3. **Kostoja nuk krahasohet me atë që paguan klienti.** Paketat janë në lekë (Starter 1 500 lekë për 10 000 mesazhe, pra 0.15 lekë për mesazh). OpenAI faturon në dollarë për token.

## Të dhënat e 1–2 dhjetorit 2026 (nga `ai_usage_daily`)
| Modeli | Thirrje | Input | I ruajtur | Output |
|---|---|---|---|---|
| gpt-5.6-luna | 547 | 2 572 498 | 0 | 117 973 |

Gjithsej 200 mesazhe AI, mesatarisht rreth 13.5K token për mesazh. Input-i përbën rreth 96% të token-ave. Kolona e input-it të ruajtur matet që nga `7134d6ec`.

### Shembull me çmim hipotetik
Çmimet janë marrë nga GPT-5, sepse çmimi i vërtetë i luna nuk dihet: 1.25 $ për 1M input, 0.125 $ për input të ruajtur, 10 $ për 1M output.

- Input: 3.22 $. Output: 1.18 $. **Gjithsej: 4.40 $.**
- **Për mesazh: rreth 0.022 $, pra rreth 2 lekë.** Starter paguan 0.15 lekë për mesazh, që del rreth 13 herë më pak.
- Kujdes: çmimi është hamendje, dhe këto mesazhe përfshijnë shumë testime (Chat Lab, onboarding, Asistenti).

## Propozimi
1. **Tabelë çmimesh për modelet**, që administratori e plotëson te Cilësimet:
   - dollarë për 1M token input, input të ruajtur dhe output, për çdo model;
   - kursi i dollarit në lekë.

   Një model pa çmim shfaqet si "pa çmim", jo si 0. Çmime të hamendësuara nuk futen në kod.
2. **Formula:** `(input − cached) × çmimi_input + cached × çmimi_cached + output × çmimi_output`, e shfaqur në lekë dhe në dollarë.
3. **Kartat sipër faqes:**
   - kosto këtë muaj;
   - kosto për mesazh, krahasuar me çmimin për mesazh të çdo pakete;
   - parashikim deri në fund të muajit;
   - kursimi nga input-i i ruajtur.
4. **Tabelat:**
   - sipas përdoruesit: *Na kushton*, *Paguan* (çmimi i paketës) dhe *Marzhi*, me jeshile ose të kuqe;
   - sipas biznesit dhe sipas ditës: kosto në lekë;
   - sipas modelit: kosto e ndarë në input, input të ruajtur dhe output.

   Token-at mbeten si shifër dytësore.
5. **Ndershmëria e shifrës:**
   - Faqja e shënon qartë si **vlerësim** nga token-at, jo si faturë.
   - Kërkimi në web (burimet live) faturohet për thirrje dhe nuk hyn te token-at. Kjo shënohet në faqe.
   - Më vonë: krahasim me API e kostove të OpenAI, që kërkon çelës administratori.

## Puna
Rreth 1 ditë:
- një tabelë e re për çmimet, me migration;
- faqja e çmimeve te Cilësimet;
- ndryshimet te `src/lib/admin/usage.ts` dhe `src/app/admin/usage/page.tsx`;
- teste për formulën dhe për modelet pa çmim.
