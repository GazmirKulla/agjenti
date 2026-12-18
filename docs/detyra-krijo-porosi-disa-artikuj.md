# Detyrë: «Krijo porosi» plotëson disa artikuj nga biseda

Statusi: e hapur (18 dhjetor 2026). Ndiqet te Platform Admin → Detyrat.

## Problemi

Kur pronari hap «Krijo porosi», leximi i bisedës plotëson vetëm **një** artikull: kontrata kthen një `product_id` dhe një `quantity`. Kur klienti porosit disa artikuj, forma hapet me njërin.

Rasti në prodhim: Zana Store, biseda me @mario.zaka1 (conversation `61082b06-2712-4372-a473-27127433c9ff`, 11 dhjetor). Klienti porositi dy puzzle 30×40 me 48 copëza, një për secilin fëmijë, me foto të ndryshme («30x40 me 48 cope / Per secilin»; stafi: «po i bej te dyja me 30x40 me 48 pjese»). Porosia #1063 doli 5 400 lekë. Forma shfaq një artikull të vetëm.

## Kodi

- Serveri, ky repo:
  - `src/lib/conversations/form-prefill.ts` (`prefillForm`, `prefillContract`, `checkValue`, `mergePrefill`, `pickSelection`, `catalogDetails`)
  - `prompts/agjenti-i-klienteve/plotesimi-i-formave.md`
  - `prompts/agjenti-i-klienteve/zgjedhjet-e-porosise.md`
  - `src/lib/conversations/order-selection-prefill.ts`
  - `src/app/api/businesses/[id]/conversations/[conversationId]/prefill/route.ts`
  - shiko edhe `docs/plan-multi-item-orders.md`
- Web-i: forma «Krijo porosi» e Inbox-it, ky repo.
- App-i mobile, repo `agjenti-mobile`: `src/components/conversation-forms.tsx`. Shiko `OrderForm`, callback-un e `usePrefill`, `setLines`, `applyPicked` dhe llojin `Prefill`.

## Çfarë duhet

1. Kontrata e leximit kthen një listë artikujsh (deri në 5). Për secilin: produkti nga katalogu, sasia dhe citimi nga biseda.
   - Dy artikuj njësoj që dallojnë në të dhëna (foto, emra, temë) dalin si rreshta të veçantë.
   - Dy njësoj pa dallim dalin si një rresht me sasi.
   - Një artikull që klienti e anuloi ose e zëvendësoi nuk del.
   - Serveri pranon vetëm id nga katalogu dhe sasi të vlefshme.
2. Varianti, zgjedhjet (tema, masa) dhe fushat lexohen për çdo artikull. Ruaj buxhetin e kohës së rrugës (60 s) dhe koston: një lexim i zgjedhjeve për të gjithë artikujt, ose kufizo.
3. Përputhshmëria: `product_id`, `quantity`, `product` dhe `selection` mbeten si artikulli i parë, që versionet e vjetra të app-it të mos prishen.
4. App-i dhe web-i hapin formën me të gjithë artikujt. Secili mbetet i ndryshueshëm dhe mund të fshihet. Mos e mbishkruaj një artikull që pronari e ka ndryshuar.
5. Rregulli i detyrueshëm te `AGENTS.md`: asnjë listë fjalësh ose regex për kuptimin e bisedës. Kuptimin e jep modeli, serveri kontrollon vetëm skemën, id-të dhe vlerat.

## Testet dhe pranimi

- Teste deterministe për kontrollet e serverit.
- Test live sintetik sipas `src/lib/conversations/form-prefill-product.live.test.ts` (me `AGJENTI_LIVE_EVAL=1`), në disa gjuhë:
  - dy njësoj «për secilin»;
  - dy produkte të ndryshme;
  - një produkt me sasi 3;
  - një artikull i anuluar;
  - një zëvendësim.
- Përditëso snapshot-in e kontratës dhe `src/lib/agent-report/capabilities.ts` (rreshti «Krijo porosi nga biseda»).
- Lint, typecheck dhe teste në të dy repot.
- Provë vizuale në app nëpërmjet web-it lokal: `npm run start:local` te mobile, me backend-in në portën 3003.
- Te biseda e Mario-s forma hapet me dy artikuj.
