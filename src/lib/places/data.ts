/**
 * The places the Agent delivers to, as reference data (not a reading of what a customer means): the municipalities of
 * Albania (61 bashki, each with its 373 njësi administrative, from the 2014 reform, Law 115/2014), Kosovo (38 komuna)
 * and North Macedonia (80 komuna, the 10 of Skopje included). Names are in Albanian; `aka` holds the other official
 * name where it differs, for the model to recognise. A customer's village or neighbourhood is placed by the model in
 * the unit or municipality that contains it; the server checks only that the id exists here.
 * Changing a name keeps its id (ids are stored with orders): add the new name and leave the id as it is.
 */
export const COUNTRY_NAMES = { AL: "Shqipëri", XK: "Kosovë", MK: "Maqedoni e Veriut" } as const;
export type CountryCode = keyof typeof COUNTRY_NAMES;

/** Albania: [bashkia, its administrative units (the seat among them)]. */
export const ALBANIA: [string, string[]][] = [
  ["Belsh", ["Belsh", "Fierzë", "Grekan", "Kajan", "Rrasë"]],
  ["Berat", ["Berat", "Otllak", "Roshnik", "Sinjë", "Velabisht"]],
  ["Bulqizë", ["Bulqizë", "Fushë-Bulqizë", "Gjoricë", "Martanesh", "Ostren", "Shupenzë", "Trebisht", "Zerqan"]],
  ["Cërrik", ["Cërrik", "Gostimë", "Klos", "Mollas", "Shalës"]],
  ["Delvinë", ["Delvinë", "Vergo"]],
  ["Devoll", ["Bilisht", "Hoçisht", "Miras", "Progër", "Qendër Bilisht"]],
  ["Dibër", ["Arras", "Fushë-Çidhën", "Kala e Dodës", "Kastriot", "Lurë", "Luzni", "Maqellarë", "Melan", "Muhurr", "Peshkopi", "Selishtë", "Sllovë", "Tomin", "Zall-Dardhë", "Zall-Reç"]],
  ["Dimal", ["Cukalat", "Dimal", "Kutalli", "Poshnjë"]],
  ["Divjakë", ["Divjakë", "Grabian", "Gradishtë", "Remas", "Tërbuf"]],
  ["Dropull", ["Dropull i Poshtëm", "Dropull i Sipërm", "Pogon"]],
  ["Durrës", ["Durrës", "Ishëm", "Katund i Ri", "Manëz", "Rrashbull", "Sukth"]],
  ["Elbasan", ["Bradashesh", "Elbasan", "Funarë", "Gjergjan", "Gjinar", "Gracen", "Labinot-Fushë", "Labinot-Mal", "Papër", "Shirgjan", "Shushicë", "Tregan", "Zavalinë"]],
  ["Fier", ["Cakran", "Dërmenas", "Fier", "Frakull", "Levan", "Libofshë", "Mbrostar Ura", "Portëz", "Qendër", "Topojë"]],
  ["Finiq", ["Aliko", "Dhivër", "Finiq", "Livadhja", "Mesopotam"]],
  ["Fushë-Arrëz", ["Blerim", "Fierzë", "Fushë-Arrëz", "Iballë", "Qafë-Mali"]],
  ["Gjirokastër", ["Antigonë", "Cepo", "Gjirokastër", "Lazarat", "Lunxhëri", "Odrie", "Picar"]],
  ["Gramsh", ["Gramsh", "Kodovjat", "Kukur", "Kushovë", "Lenie", "Pishaj", "Poroçan", "Skënderbegas", "Sult", "Tunjë"]],
  ["Has", ["Fajzë", "Gjinaj", "Golaj", "Krumë"]],
  ["Himarë", ["Himarë", "Horë-Vranisht", "Lukovë"]],
  ["Kamëz", ["Kamëz", "Paskuqan"]],
  ["Kavajë", ["Golem", "Helmas", "Kavajë", "Luz i Vogël", "Synej"]],
  ["Këlcyrë", ["Ballaban", "Dishnicë", "Këlcyrë", "Sukë"]],
  ["Klos", ["Gurrë", "Klos", "Suç", "Xibër"]],
  ["Kolonjë", ["Barmash", "Çlirim", "Ersekë", "Leskovik", "Mollas", "Novoselë", "Qendër Ersekë", "Qendër Leskovik"]],
  ["Konispol", ["Konispol", "Markat", "Xarrë"]],
  ["Korçë", ["Drenovë", "Korçë", "Lekas", "Mollaj", "Qendër Bulgarec", "Vithkuq", "Voskop", "Voskopojë"]],
  ["Krujë", ["Bubq", "Cudhi", "Fushë-Krujë", "Krujë", "Nikël", "Kodër-Thumanë"]],
  ["Kuçovë", ["Kozare", "Kuçovë", "Lumas", "Perondi"]],
  ["Kukës", ["Arrën", "Bicaj", "Bushtricë", "Grykë-Çajë", "Kalis", "Kolsh", "Kukës", "Malzi", "Shishtavec", "Shtiqën", "Surroj", "Tërthore", "Topojan", "Ujëmisht", "Zapod"]],
  ["Kurbin", ["Fushë Kuqe", "Laç", "Mamurras", "Milot"]],
  ["Lezhë", ["Balldren", "Blinisht", "Dajç", "Kallmet", "Kolsh", "Lezhë", "Shëngjin", "Shënkoll", "Ungrej", "Zejmen"]],
  ["Libohovë", ["Libohovë", "Qendër Libohovë", "Zagori"]],
  ["Librazhd", ["Hotolisht", "Librazhd", "Lunik", "Orenjë", "Polis", "Qendër Librazhd", "Stëblevë"]],
  ["Lushnjë", ["Allkaj", "Ballagat", "Bubullimë", "Dushk", "Fier-Shegan", "Golem", "Hysgjokaj", "Karbunarë", "Kolonjë", "Krutje", "Lushnjë"]],
  ["Malësi e Madhe", ["Gruemirë", "Kastrat", "Kelmend", "Koplik", "Qendër", "Shkrel"]],
  ["Maliq", ["Gorë", "Libonik", "Maliq", "Moglicë", "Pirg", "Pojan", "Vreshtas"]],
  ["Mallakastër", ["Aranitas", "Ballsh", "Fratar", "Greshicë", "Hekal", "Kutë", "Ngraçan", "Qendër Dukas", "Selitë"]],
  ["Mat", ["Baz", "Burrel", "Derjan", "Komsi", "Lis", "Macukull", "Rukaj", "Ulëz"]],
  ["Memaliaj", ["Buz", "Krahës", "Luftinjë", "Memaliaj", "Memaliaj Fshat", "Qesarat"]],
  ["Mirditë", ["Fan", "Kaçinar", "Kthellë", "Orosh", "Rrëshen", "Rubik", "Selitë"]],
  ["Patos", ["Patos", "Ruzhdie", "Zharrëz"]],
  ["Peqin", ["Gjoçaj", "Karinë", "Pajovë", "Peqin", "Përparim", "Shezë"]],
  ["Përmet", ["Çarçovë", "Frashër", "Përmet", "Petran", "Qendër Piskovë"]],
  ["Pogradec", ["Buçimas", "Çërravë", "Dardhas", "Pogradec", "Proptisht", "Trebinjë", "Udenisht", "Velçan"]],
  ["Poliçan", ["Poliçan", "Tërpan", "Vërtop"]],
  ["Prrenjas", ["Prrenjas", "Qukës", "Rrajcë", "Stravaj"]],
  ["Pukë", ["Gjegjan", "Pukë", "Qelëz", "Qerret", "Rrapë"]],
  ["Pustec", ["Pustec"]],
  ["Roskovec", ["Kuman", "Kurjan", "Roskovec", "Strum"]],
  ["Rrogozhinë", ["Gosë", "Kryevidh", "Lekaj", "Rrogozhinë", "Sinaballaj"]],
  ["Sarandë", ["Ksamil", "Sarandë"]],
  ["Selenicë", ["Armen", "Brataj", "Kotë", "Selenicë", "Sevaster", "Vllahinë"]],
  ["Shijak", ["Gjepalaj", "Maminas", "Shijak", "Xhafzotaj"]],
  ["Shkodër", ["Ana e Malit", "Bërdicë", "Dajç", "Guri i Zi", "Postribë", "Pult", "Rrethinat", "Shalë", "Shkodër", "Shosh", "Velipojë"]],
  ["Skrapar", ["Bogovë", "Çepan", "Çorovodë", "Gjerbës", "Leshnjë", "Potom", "Qendër Skrapar", "Vendreshë", "Zhepë"]],
  ["Tepelenë", ["Kurvelesh", "Lopës", "Qendër Tepelenë", "Tepelenë"]],
  ["Tiranë", ["Baldushk", "Bërzhitë", "Dajt", "Farkë", "Kashar", "Krrabë", "Ndroq", "Petrelë", "Pezë", "Shëngjergj", "Tiranë", "Vaqarr", "Zall-Bastar", "Zall-Herr"]],
  ["Tropojë", ["Bajram Curri", "Bujan", "Bytyç", "Fierzë", "Lekbibaj", "Llugaj", "Margegaj", "Tropojë"]],
  ["Vau i Dejës", ["Bushat", "Hajmel", "Shllak", "Temal", "Vau i Dejës", "Vig-Mnelë"]],
  ["Vlorë", ["Novoselë", "Orikum", "Qendër Vlorë", "Shushicë", "Vlorë"]],
  ["Vorë", ["Bërxullë", "Prezë", "Vorë"]],
];

/** Kosovo: [komuna, other official name]. */
export const KOSOVO: [string, string?][] = [
  ["Deçan", "Dečani"], ["Dragash", "Dragaš"], ["Drenas", "Gllogoc, Glogovac"], ["Ferizaj", "Uroševac"], ["Fushë Kosovë", "Kosovo Polje"],
  ["Gjakovë", "Đakovica"], ["Gjilan", "Gnjilane"], ["Graçanicë", "Gračanica"], ["Hani i Elezit", "Elez Han"], ["Istog", "Istok"],
  ["Junik"], ["Kaçanik", "Kačanik"], ["Kamenicë", "Kamenica"], ["Klinë", "Klina"], ["Kllokot", "Klokot"], ["Leposaviq", "Leposavić"],
  ["Lipjan", "Lipljan"], ["Malishevë", "Mališevo"], ["Mamushë", "Mamuša"], ["Mitrovicë e Jugut", "Mitrovicë, Mitrovica"],
  ["Mitrovicë e Veriut", "Severna Mitrovica"], ["Novobërdë", "Novo Brdo"], ["Obiliq", "Obilić"], ["Partesh", "Parteš"], ["Pejë", "Peć"],
  ["Podujevë", "Podujevo"], ["Prishtinë", "Priština"], ["Prizren"], ["Rahovec", "Orahovac"], ["Ranillug", "Ranilug"], ["Shtërpcë", "Štrpce"],
  ["Shtime", "Štimlje"], ["Skënderaj", "Srbica"], ["Suharekë", "Suva Reka"], ["Viti", "Vitina"], ["Vushtrri", "Vučitrn"],
  ["Zubin Potok"], ["Zveçan", "Zvečan"],
];

/** North Macedonia: [komuna, other official name]. The ten of Skopje carry the city's name. */
export const NORTH_MACEDONIA: [string, string?][] = [
  ["Aerodrom (Shkup)", "Aerodrom, Skopje"], ["Butel (Shkup)", "Butel, Skopje"], ["Qendër (Shkup)", "Centar, Skopje"], ["Çair (Shkup)", "Čair, Skopje"],
  ["Gazi Babë (Shkup)", "Gazi Baba, Skopje"], ["Gjorçe Petrov (Shkup)", "Gjorče Petrov, Skopje"], ["Karposh (Shkup)", "Karpoš, Skopje"],
  ["Kisella Vodë (Shkup)", "Kisela Voda, Skopje"], ["Saraj (Shkup)", "Saraj, Skopje"], ["Shuto Orizarë (Shkup)", "Šuto Orizari, Skopje"],
  ["Haraçinë", "Aračinovo"], ["Berovë", "Berovo"], ["Manastir", "Bitola"], ["Bogdanc", "Bogdanci"], ["Bogovinë", "Bogovinje"], ["Bosilovë", "Bosilovo"],
  ["Bërvenicë", "Brvenica"], ["Qendër Zhupë", "Centar Župa"], ["Çashkë", "Čaška"], ["Çeshinovë-Obleshevë", "Češinovo-Obleševo"],
  ["Çuçer-Sandevë", "Čučer-Sandevo"], ["Dibër", "Debar"], ["Debarcë", "Debarca"], ["Dellçevë", "Delčevo"], ["Demir Hisar"], ["Demir Kapi", "Demir Kapija"],
  ["Dojran", "Star Dojran"], ["Dollnen", "Dolneni"], ["Gjevgjeli", "Gevgelija"], ["Gostivar"], ["Gradsko"], ["Ilinden"], ["Jegunovcë", "Jegunovce"],
  ["Karbinci"], ["Kavadar", "Kavadarci"], ["Kërçovë", "Kičevo"], ["Koçan", "Kočani"], ["Konçe", "Konče"], ["Kratovë", "Kratovo"],
  ["Kriva Pallankë", "Kriva Palanka"], ["Krivogashtan", "Krivogaštani"], ["Krushevë", "Kruševo"], ["Kumanovë", "Kumanovo"], ["Likovë", "Lipkovo"],
  ["Llozovë", "Lozovo"], ["Mavrovë dhe Rostushë", "Mavrovo and Rostuša"], ["Kamenicë e Maqedonisë", "Makedonska Kamenica"],
  ["Brod i Maqedonisë", "Makedonski Brod"], ["Mogillë", "Mogila"], ["Negotinë", "Negotino"], ["Novac", "Novaci"], ["Novo Sellë", "Novo Selo"],
  ["Ohër", "Ohrid"], ["Pehçevë", "Pehčevo"], ["Petrovec"], ["Pllasnicë", "Plasnica"], ["Përlep", "Prilep"], ["Probishtip", "Probištip"],
  ["Radovish", "Radoviš"], ["Rankovcë", "Rankovce"], ["Resnjë", "Resen"], ["Rosoman"], ["Shën Nikollë", "Sveti Nikole"], ["Sopishtë", "Sopište"],
  ["Nagoriçan i Vjetër", "Staro Nagoričane"], ["Shtip", "Štip"], ["Strugë", "Struga"], ["Strumicë", "Strumica"], ["Studeniçan", "Studeničani"],
  ["Tearcë", "Tearce"], ["Tetovë", "Tetovo"], ["Vallandovë", "Valandovo"], ["Vasilevë", "Vasilevo"], ["Velesh", "Veles"], ["Vevçan", "Vevčani"],
  ["Vinicë", "Vinica"], ["Vrapçisht", "Vrapčište"], ["Zelenikovë", "Zelenikovo"], ["Zhelinë", "Želino"], ["Zërnovc", "Zrnovci"],
];
