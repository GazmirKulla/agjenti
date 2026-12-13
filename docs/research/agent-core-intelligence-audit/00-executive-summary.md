# 00. Përmbledhje ekzekutive — Auditimi i Agent Core (13 dhjetor 2026)

**Natyra:** vetëm kërkim. Asnjë ndryshim kodi, databaze, konfigurimi apo njohurish; vetëm lexime `SELECT` në
prodhim; asnjë provë LLM me pagesë. Kodi i auditimit: `main e0df2225`.

**Dokumentet:** 01 arkitektura · 02 shkaqet për 50 bisedat + matrica · 03 prompt-et dhe konteksti · 04 pyetjet
A–H + krahasimi me auditimet e mëparshme · 05 arkitektura e synuar · 06 vlerësimi · 07 roadmap-i.

**Etiketat:** [V-kod] i provuar në kod · [V-transkript] i provuar në transkripte · [V-të dhëna] i provuar në
prodhim · [I] përfundim i arsyetuar · [H] hipotezë me metodë verifikimi.

## Numrat, të rillogaritur

- 17/32 porosi, 41 përgjigje bosh në 19 biseda, 25 kalime: **konfirmohen** [V-transkript].
- Vlerësimi im: **17 mirë / 13 me probleme / 20 dështime** (raporti: 18/11/21). Nga 20 dështimet:
  - 11 vijnë nga konfigurimi që mungon + heshtja;
  - 4 ishin të derivueshme;
  - 1 multi-pyetje;
  - 4 defekte (04, 21, 25, 32).
- **Korrigjime të raportit:**
  - Baseline-i ka gjasa të jetë `acb2375c`, jo `4e163f66` [I].
  - "Pret pronarin" ishte **parazgjedhje** e platformës, jo zgjedhje e Barriera-s [V-të dhëna].
  - Te 12 gjendja e porosisë ishte e saktë; mashtrues ishte vetëm teksti [V-transkript].
- Asnjë ndryshim pas provës nuk i prek shkaqet [V-kod].

**Korrigjime pas rishikimit (13.12):** 22 ishte pyetje pranë pranimit, jo kusht "me kartë" (02 RC7, 04 §C); te 23
porosia u krijua me vonesë, ajo që humbi është 25 (04 §G); roadmap-i u rirendit (07).

## Përgjigjet e 9 pyetjeve

**1. Pesë dobësitë kryesore**
1. **Vendimi i heshtjes i lihet modelit me udhëzime kontradiktore.** Njëra pjesë thotë "thuaj që po e kontrollon",
   tjetra "mos e përmend kurrë". Parazgjedhja `wait` i paraqitet modelit si zgjedhje e pronarit (RC1) [V-kod].
2. **Kontratat njohin një pyetje për turn.** `unanswered` është i vetëm, `answer` është në njëjës dhe `Observation`
   s'ka fushë për pyetjet. Pyetjet e tjera humbin pa gjurmë (RC2) [V-kod].
3. **Asnjë kontratë mes asaj që u ekzekutua dhe asaj që thuhet.** Pohimet për efektet nuk kanë slot serveri (RC6)
   [V-kod].
4. **Pa lexime të drejtuara nga modeli.** "Mjaftojnë 3 copë?" dhe "a vjen të premten?" përfundojnë si njohuri që
   mungon (RC4) [V-kod].
5. **Kalimi te stafi vjen si pasojë e heshtjes, jo si zgjidhje.** 14 nga 25 kalime erdhën pas pyetjesh pa përgjigje
   (RC9) [V-transkript; ndarja e 14-ës I].

**2. Sa probleme ndajnë shkaqet?** Problemet e 33 bisedave (me probleme + dështime) grupohen në 14 shkaqe.
- 4 shkaqe (RC1, RC2, RC4, RC9) mbulojnë rreth 3/4 e bisedave me probleme [I].
- Vetëm RC1 shfaqet në 19 biseda.

**3. Arkitekturore apo bugs?** 8 shkaqe janë arkitekturore/sistemike, 3 defekte të izoluara, 1 konfigurim dhe 2 të
testit. Defektet janë:
- citati me `includes` të saktë (RC3);
- projeksioni i fushave (RC5);
- `empty_process_reply` (RC11).

**4. A e kufizon arkitektura inteligjencën?** Po, në mënyrë të matshme, por jo në thelb.
- Ndarja lexim → gjendje deterministe → përgjigje është e shëndetshme dhe e mban sigurinë. Në 50 biseda s'pati asnjë
  veprim pa pranim të vlefshëm.
- Kufizimet vijnë nga **kontratat e ngushta**, **politikat kontradiktore** dhe **mungesa e leximeve**, jo nga numri
  i thirrjeve [I, mbështetur me V-kod].

**5. Çfarë të thjeshtohet, hiqet, ruhet, ridizenjohet**
- **Thjeshto:**
  - prompt-et e njohurisë që mungon, në një tekst të drejtuar nga serveri;
  - rregullat `clarify`, që të ngarkohen sipas arsyes;
  - listën e vendeve.
- **Hiq:**
  - kontradiktën K1/K2;
  - "Report at most one";
  - pohimin "owner chose" kur s'është zgjedhur.
- **Ruaj:**
  - ndarjen e thirrjeve;
  - validimin në server;
  - slot-et;
  - ciklin e `knowledge_requests`;
  - politikat si cilësime.
- **Ridizenjo:**
  - kontratën e pyetjeve (`asks`);
  - vendimin e heshtjes, që të kalojë te serveri;
  - pohimet e efekteve, që të shkojnë në slot-e.

**6. Ndryshimi me ndikimin më të madh.** Regjistri `asks` + politika e pritjes si gjendje serveri (P0-1 + P1-1).
Prek ≈ 25 nga 33 bisedat me probleme [I]. Nuk shton asnjë thirrje LLM.

**7. Çfarë të zbatohet e para dhe pse.** P0-1 → P0-3 → P0-4 → P0-2.
- Janë të vogla dhe të provuara në kod.
- Nuk ndryshojnë kontratën e modelit (përveç projeksionit).
- Heqin kontradiktën që pengon matjen e çdo gjëje tjetër.
- *Rishikuar 13.12:* replay-t E1–E3 **nuk u miratuan**. Në vend të tyre P0-0 (instrumentimi i harness-it, pa provë live)
  vjen para P0. Shuma "≈ $0.6" ishte mospërputhje: 06 §5 e vlerëson ≈ $0.3. Roadmap-i i rishikuar është te 07.
- Pastaj P1-1.

**8. Çfarë të mos ndryshohet**
- Autorizimi determinist dhe pritjet me skadim.
- Atomiciteti i pranimit me faktet e tij.
- Validimi i citateve: forcohet me palosje, nuk dobësohet.
- Mbrojtja nga dyfishimi.
- Slot-et e çmimeve.
- Fshehja e numrit të stokut kur pronari e ka zgjedhur.
- Heshtja kur pronari **e ka zgjedhur** atë.
- Editori i workflow-ve.
- Rregulli pa lista frazash.

Alt 3 (agjent me cikël mjetesh) nuk justifikohet nga evidenca.

**9. Të provuara kundrejt hipotezave**
- **Të provuara [V-kod / V-transkript / V-të dhëna]:**
  - Kontradikta K1/K2/K3 dhe parazgjedhja `wait`.
  - `unanswered` njëjës; mungesa e `asks` te `Observation`/`Snapshot`.
  - `includes` i saktë kundrejt `quotes()`.
  - Fushat e serverit të dukshme te leximi.
  - Mungesa e slot-eve të efekteve.
  - `display: availability` dhe `hasStockFor` vetëm brenda porosisë.
  - Refuzimet sipas bisedës (01, 23×2, 25, 37×2, 21).
  - Dyfishimet në `knowledge_requests`.
  - Numrat e provës.
- **Hipoteza [H], me verifikimin e propozuar:**
  - Cila fjali e prompt-it fitoi në secilën heshtje (E1).
  - Sa përgjigje u hodhën nga serveri e sa s'u shkruan fare (E2).
  - Leximi i saktë i `staffNeed` te 37 (gjurmë).
  - Frekuenca e mospërputhjeve të modelit (E4, pass^3).
  - Efekti i prompt caching.
  - Shkaku i dyfishimeve të `knowledge_requests`.
  - Përmirësimet e pritshme në 07: të gjitha janë vlerësime, jo matje.

## Krahasimi me auditimet e mëparshme (detaje te 04)

- **U përmirësua:**
  - korrigjim + pranim;
  - konflikti dërgesë/njohuri;
  - pyetjet e checkout-it të bashkuara;
  - përshkallëzimi kontekstual.
- **Mbetet:**
  - `needsClarification` atomik;
  - refuzimi atomik;
  - pa lexime të drejtuara;
  - zgjedhja e njohurive pa histori;
  - placeholder-at shqip;
  - revizioni i kopjuar.
- **U anashkalua nga auditimet e mëparshme:**
  - K1/K2 dhe parazgjedhja e paraqitur si zgjedhje;
  - kontrata me një pyetje;
  - `includes` kundrejt `quotes()`;
  - projeksioni `server_value`;
  - slot-et e efekteve;
  - dyfishimet në prodhim.
- **Përfundime që duhen korrigjuar:**
  - "cilësimi ‘pret pronarin’";
  - baseline-i;
  - dështimi i gjendjes te 12;
  - "stoku s'jepet";
  - vlerësimet "po" te `capabilities.ts` për njohuritë.

## Çfarë u verifikua në këtë audit

- `npx vitest run src/lib/orchestration src/lib/conversations`: 106 skedarë kaluan, 6 të anashkaluar; 963 teste
  kaluan, 58 të anashkaluara.
- Kërkimi për heuristika gjuhësore në `orchestration` dhe `conversations` gjeti vetëm validime formati (UUID,
  email, telefon, datë). S'gjeta interpretim kuptimi me lista frazash.
- Një test i përkohshëm lokal mati listën e vendeve (12,406 karaktere); u fshi pas matjes.
- `git status` i `src` është i pastër.
