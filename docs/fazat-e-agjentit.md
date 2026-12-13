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

Të hapura:
- Çmimi në euro i pyetur bashkë me një pyetje tjetër në një mesazh: 12 nga 16 prova live e dhanë.
- Kur mungon vetëm një pjesë e përgjigjes dhe biznesi ka zgjedhur “Pret përgjigjen tënde”, klientit nuk i thuhet që ajo pjesë mungon. Është sjellje e caktuar; ndryshimi kërkon vendimin e pronarit.
- Listat e gjata (p.sh. 44 tema) jepen shpesh të plota kur klienti pyet çfarë ka.

## Për fazën 2: Veprime (gjetur, nuk ndreqen tani)

Testi sintetik i Zana Store, 13 dhjetor: 2 nga 6 porosi u regjistruan.
- Pyetja për një zgjedhje (p.sh. personazhi) nuk tregon çfarë ka për të zgjedhur që herën e parë.
- Kur klienti ia lë zgjedhjen biznesit, Agjenti pyet përsëri. Duhet pranuar si vendim (“e zgjedh biznesi”), dhe një fjalë që nuk thotë asgjë (“modeli nr. 2”) nuk duhet pranuar.
- Kur dërgesa nuk është konfiguruar te paneli, përmbledhja tregon totalin pa dërgesën dhe nuk e thotë. Alternativa e plotë: faqja e biznesit i deklaron mënyrat e dërgesës dhe llogarit tarifën (kontrata 2.1).
- Kur klienti nuk e pohon qartë përmbledhjen, biseda mbyllet pa i thënë se porosia nuk është regjistruar ende.
