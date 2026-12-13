# Fazat e Agjentit të klientit

Vendim i pronarit (13 dhjetor 2026): provat dhe ndreqjet bëhen grup pas grupi. Rregulli është te `AGENTS.md`; këtu mbahet gjendja. Grupin e mbyll vetëm pronari.

| Faza | Grupi i testimit | Gjendja |
|---|---|---|
| 1 | Informacione | **Në punë** |
| 2 | Veprime (porosi, rezervime, ndryshime, anulime) | Pret mbylljen e fazës 1 |
| 3 | Gjuha, Sjellja me klientin | Më pas; radhën e cakton pronari |

## Faza 1: Informacione

Ndrequr më 13 dhjetor, për çdo biznes:
- Teksti “[produkt i paverifikuar]” nuk i shkon më klientit: serveri e refuzon përgjigjen dhe Agjenti e shkruan sërish.
- Çmimi nuk mbart më fjalë shqip në gjuhë të tjera (“3500 ALL për Cope”); fjalët rreth shumës i shkruan Agjenti në gjuhën e klientit.
- Përgjigjja që pronari ka shkruar për një pyetje (p.sh. çmimi në euro) përdoret edhe kur udhëzimi thotë “vetëm çmimi i katalogut”.
- Variantet me të njëjtin çmim thuhen bashkë.
- Pyetja “a e keni?” për një produkt që biznesi nuk ia numëron stokun merr çmimin dhe variantet nga katalogu, me shënimin që gjendja e tanishme do të verifikohet. Më parë merrte vetëm “stoku nuk mund të konfirmohet” (Lende Drusore Destani, 13 dhjetor). Provë live me biznes sintetik: 14 nga 15 përgjigje në shqip, anglisht dhe italisht dhanë çmimin ose përmasat; një në anglisht tha vetëm që gjendja verifikohet. Para ndreqjes, prova e parë në shqip dhe ajo në anglisht nuk dhanë asgjë nga katalogu (vetëm përshëndetje dhe “do t’ju njoftojmë”); italishtja kaloi 2 nga 2.
- Kur një pyetje pret pronarin, Agjenti nuk e përsërit “ende po pres” në çdo mesazh. Një “ok” merr përgjigje vetëm për veten, një pyetje tjetër merr përgjigjen e vet, dhe pritja përmendet sërish vetëm kur klienti e kërkon. Provë live: 4 nga 4.

Vendim i pronarit (13 dhjetor): Agjenti flet si i brendshëm i biznesit (“ne”), jo si asistent që pyet dikë tjetër.
- Kur nuk e di përgjigjen, i thotë klientit “do t’ju kthejmë përgjigje pak më vonë” dhe njofton pronarin. Kjo është parazgjedhja e re; biznesi mund të zgjedhë ndryshe.
- Kur përgjigjja do ta angazhonte biznesin përtej ofertës së zakonshme (sasi e madhe, bashkëpunim, përjashtim), biseda i kalon stafit.
- Nuk thotë vetë që është automatik; kur klienti pyet sinqerisht nëse flet me robot, nuk pretendon se është njeri.

Të hapura:
- Çmimi në euro i pyetur bashkë me një pyetje tjetër në një mesazh: 12 nga 16 prova live e dhanë. Pronari e la për më vonë; plani për çdo biznes: [plan-cmimi-ne-monedhe-tjeter.md](plan-cmimi-ne-monedhe-tjeter.md).
- Listat e gjata: vendim i pronarit (13 dhjetor) — Agjenti thotë sa janë, përmend deri në gjashtë dhe pyet çfarë pëlqen klienti; lista e plotë jepet vetëm kur kërkohet. Provë me modelin real: lista e plotë nuk doli asnjëherë pa u kërkuar, por në 5 nga 15 përgjigje përmendi më shumë se gjashtë.
- Kur pronari i përgjigjet klientit vetë në bisedë, pyetjet që prisnin përgjigjen e tij mbyllen si “dismissed”. Përgjigjja e tij nuk ruhet si njohuri, kështu që herën tjetër Agjenti pyet sërish (Destani, 13 dhjetor: “ka plot arre të thatë”, “arreja vjen e çrregullt”).
- Pas kësaj mbyllje, kërkesa e klientit te `conversation_states` mbetet `waiting_owner`.
- `agent_turns.elapsed_ms` është 0 në çdo radhë, ndërkohë që vonesa reale ishte 7–20 sekonda.
- Konfigurim i biznesit, jo motor: “Dërrasa Arrë” te Destani nuk ka gjerësi. Fusha `gjeresia` është bosh (“Të ndryshme”), prandaj pyetja “sa janë të gjera?” s'ka përgjigje.
- Shpjegimi i produkteve (Zana Store, 13 dhjetor). Testi sintetik i grupit: 7 nga 7 pyetje me përgjigje të sakta, por asnjëra nuk kërkonte shpjegim produkti; u shtua biseda “Shpjegimi i produkteve” për çdo biznes. Prova me modelin real (2 biseda, 14 pyetje; 2 pa përgjigje nga modeli) nxori:
  Ndreqja për gjetjet e motorit u publikua më 13 dhjetor, por nuk është provuar ende me modelin real; pronari e la provën për më vonë. Gjetjet:
  - Emri del dy herë kur modeli e shkruan të lakuar para slot-it: “*Bluzën me Personazhe* Bluza me Personazhe”.
  - I njëjti çmim i përsëritur për çdo variant: “1200 ALL, 1200 ALL, 1200 ALL dhe 1200 ALL”.
  - “Si është bluza?” merr listën e zgjedhjeve, jo përshkrimin: asnjë nga 4 produktet s'kishte përshkrim (u shtuan më 13 dhjetor te Zana Store dhe te Agjenti), dhe njohuria se fëmija është personazhi kryesor nuk u përdor.
  - Një herë u la jashtë varianti “A4 – 24 copëza”.
  - “Porositë për puzzle bëhen përmes DM” iu tha klientit që ishte tashmë në DM.
  - Të dhëna në kundërshtim: te bluza fotoja është opsionale në katalog, por njohuritë thonë “dërgoni një foto të qartë”.
- Të folurit natyrshëm (barriera, 13 dhjetor). Agjenti e kthente pyetjen në fjali (“Tarifa e dërgesës në Tiranë është…”) dhe shkruante emrin e plotë të produktit kur dihej për çfarë flitej (“Çmimi i Barrierë Parkimi është 38 euro”). U ndreq udhëzimi i përbashkët (`biseda.md`, `katalogu.md`) dhe u shtua pika “Flet natyrshëm” te testi sintetik. Pret provën me modelin real.
- Kur sinkronizohet një faqe që nuk deklaron dorëzim, paneli thotë “mënyrat e tij u hoqën” edhe kur s'kishte asnjë.
- Klienti lexon “Lek” në vend të “ALL” në çdo përgjigje (vendim i pronarit, 13 dhjetor): e shkruan serveri para dërgimit (`customerAmounts`).

## Për fazën 2: Veprime (gjetur, nuk ndreqen tani)

Testi sintetik i Zana Store, 13 dhjetor: 2 nga 6 porosi u regjistruan.
- Pyetja për një zgjedhje (p.sh. personazhi) nuk tregon çfarë ka për të zgjedhur që herën e parë.
- Kur klienti ia lë zgjedhjen biznesit, Agjenti pyet përsëri. Duhet pranuar si vendim (“e zgjedh biznesi”), dhe një fjalë që nuk thotë asgjë (“modeli nr. 2”) nuk duhet pranuar.
- Kur dërgesa nuk është konfiguruar te paneli, përmbledhja tregon totalin pa dërgesën dhe nuk e thotë. Alternativa e plotë: faqja e biznesit i deklaron mënyrat e dërgesës dhe llogarit tarifën (kontrata 2.1).
- Kur klienti nuk e pohon qartë përmbledhjen, biseda mbyllet pa i thënë se porosia nuk është regjistruar ende.

## Për fazën 3: Gjuha dhe Sjellja (gjetur, nuk ndreqen tani)

13 dhjetor, Lende Drusore Destani dhe prova live sintetike:
- Klienti shkruan copa-copa (“Du”, “Ahh”, “Ok”) dhe Agjenti i përgjigjet secilës veç e veç: 10 mesazhe në 5 minuta.
- Pas një historie në shqip, një pyetje në anglisht mori përgjigje në shqip; një herë përshëndetja doli “Përshëndetje!” te një pyetje në anglisht.
