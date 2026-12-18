# Prompt zhvillimi: variantet me të njëjtin çmim, të grupuara nga motori

Faza 1, grupi **Informacione**. Ndreqja bëhet në motor, për çdo biznes. Lexo `AGENTS.md` para se të nisësh, sidomos rregullin për kuptimin e bisedës.

## Problemi (18 dhjetor 2026, Zana Store)
- Sugjerimi i përgjigjes ("Sugjerim nga Agjenti") dhe përgjigjja live e Agjentit i paraqesin variantet herë të grupuara dhe herë një nga një. Shembull i grupuar, 16 dhjetor 15:46: "A4 – 24, 54 ose 96 copëza: 2200 Lek". Shembull jo i grupuar: "Formati A4 – 24 copëza: 2200 Lek", "Formati A4 – 54 copëza: 2200 Lek"…
- Prova: më 17 dhjetor 00:37–00:38, i njëjti mesazh ("sa kushtojn keto puzzle?"), me të njëjtat udhëzime dhe të njëjtin katalog, u gjenerua 3 herë dhe doli në 3 forma të ndryshme. Vetëm njëra i bashkoi çmimet. Shih tabelën `reply_suggestions` të Zana Store.
- Shkaku: `withItemDetails` (`src/lib/agents/business-grounding.ts`) i jep modelit `variants` (`variantDetails`) dhe `variantPrices` (`variantPrices`, te `src/lib/products/variants.ts`) një variant për rresht. Grupimin ia lë modelit, me fjalë, te `prompts/agjenti-i-klienteve/pjeset/aftesite/katalogu.md`: "Variants with the same price are said together, once, with one slot". Modeli nuk e zbaton gjithmonë.
- Kodi dhe prompt-et e sugjerimit nuk kanë ndryshuar që nga 13 dhjetori. Ndryshimet e 18 dhjetorit në kutinë e mesazhit prekin vetëm shfaqjen (`white-space: pre-wrap`). Shkaku nuk është aty.

## Konteksti i plotë (për kë e merr këtë punë)
Ky prompt doli nga një bisedë me pronarin më 18 dhjetor. Këtu është gjithçka që u gjet, që ta vazhdosh pa atë bisedë.

**Si u vu re.** Pronari krahasoi një sugjerim të vjetër, të dërguar te klienti në Instagram (16 dhjetor, biseda `81a7e55e…`, klienti: "Si je / Do doja nje puzzle"), me sugjerimet e reja. Ai i vjetër i gruponte variantet për çdo produkt:
```
Puzzle me Personazhe – fëmija yt vendoset në të njëjtën skenë me personazhin e preferuar.
• A4 – 24, 54 ose 96 copëza: *2200 Lek*
• A3 – 48 ose 108 copëza: *2700 Lek*
```
Sugjerimet e 17 dhjetorit (biseda `b0023f87…`) dolën kështu në dy nga tri herët:
```
Puzzle me Personazhe
• Formati A4 – 24 copëza: 2200 Lek
• Formati A4 – 54 copëza: 2200 Lek
• Formati A4 – 96 copëza: 2200 Lek
…
```
Edhe më 6–7 dhjetor ka pasur të dyja format. Grupimi nuk ka qenë kurrë i siguruar nga kodi.

**Si ndërtohet sugjerimi.** `suggestReply` → `agentDraft` (`src/lib/conversations/reply-suggestion.ts`) ekzekuton radhën e vetë Agjentit (`processConversationMessage`, mode `test`) mbi një kopje të izoluar të bisedës. Pra sugjerimi dhe përgjigjja live e Agjentit kanë të njëjtin prompt dhe të njëjtin katalog. Ndreqja te katalogu i Agjentit i ndreq të dyja. Përgjigjja ruhet te `reply_suggestions.reply`.

**Çfarë merr modeli sot për një produkt me variante** (`withItemDetails`, `src/lib/agents/business-grounding.ts`):
- `variants`: një tekst nga `variantDetails`, një variant pas tjetrit, i ndarë me "; ", p.sh. `Formati 32×22 cm · 24 copëza: 2200 ALL; Formati 32×22 cm · 54 copëza: 2200 ALL; …`. Emri i zgjedhjes ("Formati", "Masa") vjen nga `namedChoiceFields`.
- `variantPrices`: `{ "32×22 cm · 24 copëza": 2200, … }`, çelësat që modeli i kopjon te `[[price:id:emri]]`.
- `renderPriceSlots` (`src/lib/products/entity-bridge.ts`) e shkruan vetë çmimin. Kur slot-e njëpasnjëshme me të njëjtin çmim janë në një rresht, e thotë çmimin një herë. Por nuk i bashkon dot rreshtat që modeli i ka ndarë.

**Të dhënat e Zana Store** (biznesi `f18c5462-2fbd-4052-91ec-499d71c37207`, produktet `source = linked`, të sinkronizuara nga faqja, sinkronizimi i fundit më 17 dhjetor 23:47 UTC). Variantet e "Foto në Puzzle" tani:

| Varianti (`options.format`) | Çmimi | Aktiv |
|---|---|---|
| 40×30 cm · 48 copëza | 2700 | po |
| 32×22 cm · 24 copëza | 2200 | po |
| 32×22 cm · 54 copëza | 2200 | po |
| 32×22 cm · 96 copëza | 2200 | po |
| 40×30 cm · 108 copëza | 2700 | po |
| A2 - 216 copëza | 4500 | jo |

Këtu ka një zgjedhje të vetme (`format`), dhe vlera e saj përmban edhe masën edhe copëzat. Grupimi sipas çmimit jep dy grupe (2200 dhe 2700). Bashkimi i teksteve në "24, 54 ose 96 copëza" nuk lejohet në kod me ndarje teksti: këtë mund ta bëjë modeli, ose duhen zgjedhje të ndara te të dhënat. Mos ia shto faqes së Zana-s si kërkesë pa e pyetur pronarin.

**Udhëzimet e agjentit të Zana Store** (`ai_agents.instructions`, historiku te `agent_configuration_versions`):
- Versioni 5 (3 dhjetor) kishte edhe: "kur ka variante, shfaq variantet … rendit variantet me çmimet e tyre". Kjo e shtynte drejt listës një nga një, megjithatë sugjerimi i grupuar i 16 dhjetorit u bë me këtë version.
- Versioni 6 (16 dhjetor 21:57 UTC) mban vetëm: "Kur klienti pyet për puzzle, paraqit dhe përmblidh vetëm variantet e puzzle-ve në formatet A3 dhe A4 … Mos përfshi formate të tjera". Tri sugjerimet e 17 dhjetorit, me tri forma të ndryshme, u bënë të gjitha me këtë version. Pra udhëzimet nuk janë shkaku.
- Ky rregull ka mbetur i vjetër: katalogu nuk ka më A3/A4, dhe A2 tani është joaktiv. Është konfigurim biznesi: e vendos pronari, dhe deri më 18 dhjetor nuk është ndryshuar. Mos e ndrysho vetë.

**Çfarë u përjashtua si shkak.** Ndryshimet e 18 dhjetorit te kutia e mesazhit (`0edfb9c4`, `334b0ad9`, `aa99b257`: sugjerimi si tekst i zbehtë te kutia) prekin vetëm shfaqjen. Rreshtat ruhen (`.composer-ghost`, `white-space: pre-wrap`). Prompt-et e katalogut (`katalogu.md`, `detaje-qe-ndihmojne.md`) nuk kanë ndryshuar që nga 13 dhjetori.

**Si lexohen të dhënat.** Me `POST $NEXT_PUBLIC_SUPABASE_URL/pg/query`, siç e përshkruan `AGENTS.md` (vetëm lexim; mos shkruaj në prodhim pa konfirmim). Shembull:
`select created_at, reply from reply_suggestions where business_id = 'f18c5462-…' and reply ilike '%puzzle%' order by created_at desc`.

**Ku është shënuar.**
- `docs/fazat-e-agjentit.md`, faza 1, "Të hapura": pika "Variantet me të njëjtin çmim nuk dalin gjithmonë bashkë" dhe pika e konfigurimit të Zana-s. Pika e vjetër "Variantet me të njëjtin çmim thuhen bashkë" (13 dhjetor), te "Ndrequr", nuk është e qëndrueshme.
- `src/lib/agent-report/capabilities.ts`, te pohimi për çmimin dhe variantet: shënimi i 17 dhjetorit (1 nga 3).

**Testet ekzistuese për t'u zgjeruar.** `src/lib/agents/business-grounding.test.ts`, `src/lib/products/variant-price-slot.test.ts`, `src/lib/products/entity-bridge.test.ts`. Prova me modelin real ndjek formën e `src/lib/orchestration/product-choices.live.test.ts`:
`AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run <skedari>.live.test.ts`. Përdor produkte të sajuara, si ai test. Teksti i klientëve është vetëm e dhënë testimi.

## Rezultati i kërkuar
1. Motori i jep modelit variantet aktive të një produkti **të grupuara sipas çmimit**, nga të dhënat (çmimi i variantit, ose çmimi i produktit kur varianti nuk ka çmim). Grupet ruajnë radhën e varianteve (`position`).
2. Për variantet me disa zgjedhje (p.sh. masa + copëza), grupimi bëhet sipas vlerave të zgjedhjeve (`options`), jo duke ndarë apo krahasuar tekstin e emrave. Ndryshojnë vetëm vlerat që ndryshojnë brenda grupit. Ndalohen regex-et dhe listat e fjalëve mbi emrat e varianteve.
3. Grupi mban një emër të vetëm për slot-in e çmimit, që `renderPriceSlots` e njeh (p.sh. emrin e variantit të parë, ose një çelës grupi të shtuar te `variantPrices`). Serveri vazhdon ta shkruajë vetë çmimin. Slot-i i një varianti të vetëm, `[[price:id:emri]]`, punon si më parë.
4. Variantet me fakt stoku të ndryshëm (p.sh. "ka mbaruar") nuk bashkohen me të tjerat. Monedhat e tjera (`otherCurrencyDetails`) grupohen njësoj ose ndahen kur çmimi në atë monedhë ndryshon.
5. `katalogu.md` përshkruan formën e re të të dhënave. Rregullat ekzistuese mbeten: kur klienti pyet vetëm për disa variante, jepen vetëm ato; çdo variant përmendet.

## Çfarë ruhet
- Slot-et `[[product:id]]`, `[[price:id]]`, `[[price:id:emri]]`, `UNVERIFIED_SLOTS` dhe bashkimi i slot-eve të njëpasnjëshme me të njëjtin çmim te `renderPriceSlots`.
- Leximi i variantit gjatë porosisë (`matchVariant`, `zgjedhjet-e-porosise.md`) dhe `variantLabel`. Grupimi është vetëm për paraqitjen te klienti.
- Asistenti (`src/lib/business-assistant/entity-readers.ts`) nuk preket, përveç nëse përdor të njëjtin funksion.

## Përjashtohet
- Udhëzimet e Zana Store dhe të çdo biznesi tjetër. Rregulli i tyre për "A3 dhe A4" ka mbetur i vjetër pas sinkronizimit të 17 dhjetorit (variantet tani janë "32×22 cm · … copëza" dhe "40×30 cm · … copëza"), por kjo është konfigurim biznesi dhe e vendos pronari.
- Ndonjë rregullim i shfaqjes te kutia e mesazhit.

## Kriteret e pranimit
- Teste njësie për grupimin: një zgjedhje dhe disa zgjedhje, variant pa çmim, çmime të ndryshme, stok i ndryshëm, monedhë e dytë, radha. Slot-i i grupit jep çmimin e duhur; një emër i panjohur mbetet `UNVERIFIED_SLOTS.price`.
- Snapshot-et te `src/lib/orchestration/__snapshots__/effective-prompts/` përditësohen.
- Provë me modelin real, me katalog si ai i Zana Store dhe me një biznes tjetër me variante (p.sh. bluza me masa): të paktën 10 gjenerime të pyetjeve "sa kushtojnë?" dhe "dua një puzzle", në shqip dhe në anglisht. Variantet me të njëjtin çmim dalin në një rresht në të paktën 9 nga 10, pa variante të humbura dhe pa çmime të gabuara. Raporto numrat realë.
- `src/lib/agent-report/capabilities.ts` dhe `docs/fazat-e-agjentit.md` përditësohen me rezultatin e provës.
- Para dorëzimit, kërko heuristika gjuhësore në rrjedhën e prekur dhe raporto ato që mbeten.

## Pas ndreqjes
- Te `docs/fazat-e-agjentit.md`, kaloje pikën nga "Të hapura" te "Ndrequr", me numrat e provës.
- Ndryshimi prek motorin dhe prompt-et e Agjentit, prandaj pas publikimit rinis edhe `agjenti-test` te Coolify, që provat e grupeve të përdorin kodin e ri.
- Provoje edhe live te Zana Store, nga butoni "Sugjerim nga Agjenti" në Inbox, me një pyetje për çmimin e puzzle-ve, dhe shëno rezultatin.
