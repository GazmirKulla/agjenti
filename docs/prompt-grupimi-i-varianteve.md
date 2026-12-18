# Prompt zhvillimi: variantet me të njëjtin çmim, të grupuara nga motori

Faza 1, grupi **Informacione**. Ndreqja bëhet në motor, për çdo biznes. Lexo `AGENTS.md` para se të nisësh, sidomos rregullin për kuptimin e bisedës.

## Problemi (18 dhjetor 2026, Zana Store)
- Sugjerimi i përgjigjes ("Sugjerim nga Agjenti") dhe përgjigjja live e Agjentit i paraqesin variantet herë të grupuara dhe herë një nga një. Shembull i grupuar, 16 dhjetor 15:46: "A4 – 24, 54 ose 96 copëza: 2200 Lek". Shembull jo i grupuar: "Formati A4 – 24 copëza: 2200 Lek", "Formati A4 – 54 copëza: 2200 Lek"…
- Prova: më 17 dhjetor 00:37–00:38, i njëjti mesazh ("sa kushtojn keto puzzle?"), me të njëjtat udhëzime dhe të njëjtin katalog, u gjenerua 3 herë dhe doli në 3 forma të ndryshme. Vetëm njëra i bashkoi çmimet. Shih tabelën `reply_suggestions` të Zana Store.
- Shkaku: `withItemDetails` (`src/lib/agents/business-grounding.ts`) i jep modelit `variants` (`variantDetails`) dhe `variantPrices` (`variantPrices`, te `src/lib/products/variants.ts`) një variant për rresht. Grupimin ia lë modelit, me fjalë, te `prompts/agjenti-i-klienteve/pjeset/aftesite/katalogu.md`: "Variants with the same price are said together, once, with one slot". Modeli nuk e zbaton gjithmonë.
- Kodi dhe prompt-et e sugjerimit nuk kanë ndryshuar që nga 13 dhjetori. Ndryshimet e 18 dhjetorit në kutinë e mesazhit prekin vetëm shfaqjen (`white-space: pre-wrap`). Shkaku nuk është aty.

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
