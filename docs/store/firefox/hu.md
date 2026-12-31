Beküldött egy webhelytérképet, a Search Console mégis „Feltérképezve – jelenleg nincs indexelve” vagy „Felfedezve – jelenleg nincs indexelve” állapottal listázza az oldalakat? A Webmaster Tools indexelést kér ezekre, és elindítja a javítás ellenőrzését, miközben Ön mással foglalkozik. Emellett tömegesen hozzáadja a webhelyeket és igazolja a tulajdonjogukat, beküldi a webhelytérképeket, áthelyezi a domaineket a Cloudflare-re, és átállítja a névszervereiket a Namecheap-nél.

Egyetlen oldalsáv a webmesterkonzolokban végzett tömeges munkához, amely egyébként órákig tartó kattintgatással járna. Jelenleg a Google Search Console-ban működik; a Bing Webmaster Tools és a Yandex.Webmaster tervben van.

**GOOGLE SEARCH CONSOLE**

- Indexelés kérése azokra az oldalakra, amelyeket a Google kihagyott. Nyissa meg az ok oldalát az Oldalindexelési jelentésben, és kattintson az „URLs from the reason page” gombra. A bővítmény az Ön megnyitott Search Console-lapján minden URL-nél az „Indexelési kérelem” gombra kattint, emberi tempóban halad, a Google napi kvótájának elérésekor szünetet tart, a végén pedig a „Javítás ellenőrzése” gombra kattint. Beillesztett lista, fájl, webhelytérkép vagy Search Console-exportálás is megfelel.
- A lista átnézése a kérés előtt. Az okhoz tartozó táblázat azt mutatja, amire a Google emlékszik, nem azt, amit a webhely most kiszolgál: gyakran átirányítást, 404-et, olyan oldalt, amely noindexet tartalmaz, vagy amelynek canonicalja máshová mutat, illetve már fel nem oldható hosztot. A „Check URLs” minden oldalt lekér az Ön böngészőjéből, és megjelöli azokat, amelyeket a Google elutasítana; a „Remove from the list” kiveszi őket a feladatból, így a napi kvóta az indexelhető oldalakra jut.
- Webhelytérképek tömegesen. Egyetlen címsablon alapján minden webhelyhez beküld egy webhelytérképet, és megmutatja, mit jelez vissza a Search Console.
- Webhelyek tömeges hozzáadása és igazolása. Illesszen be egy domainlistát: a bővítmény Search Console-tulajdonként adja hozzá őket, és DNS TXT-rekorddal igazolja a tulajdonjogot. Cloudflare esetén maga hozza létre a rekordot, és megvárja, amíg a Google látja; bármely más DNS-szolgáltatónál megmutatja a kézzel hozzáadandó rekordot.

**CLOUDFLARE ÉS NAMECHEAP**

- Cloudflare-zónák és -rekordok. Igény szerint a webhely rekordjaival együtt hozzáadja a domaineket a Cloudflare-hez.
- Névszerverek a Namecheap-nél. Namecheap API-kulccsal ugyanaz a feladat a Cloudflare-re állítja át a domainek névszervereit. Előbb minden domain DNS-rekordjait átmásolja a Namecheap-től az új zónába, így a webhely és a levelezés tovább működik. Azt a domaint, amelynek nem minden rekordja másolható át (URL-átirányítások, a Namecheap levéltovábbítása), változatlanul hagyja, és a feladatnapló megadja az okát.
- Keresés. Egyetlen táblázat minden domainről, amelyet a Cloudflare- és Namecheap-kapcsolatai látnak: melyik fiókban van, mi az állapota és mik a névszerverei. Gépeljen a szűréshez, vagy illesszen be egy domainlistát; egy kattintással megnyithat egy zónát a Cloudflare irányítópultján; exportálás CSV-be.

**BEJELENTKEZÉSI ADATOK SZÉFJE**

- Tárolja minden Google-, Cloudflare- és Namecheap-fiók bejelentkezési nevét, jelszavát és 2FA titkos kulcsát a hozzá tartozó kapcsolat mellett, és egy kattintással kérje le az aktuális 2FA-kódot.
- Titkosítva az Ön böngészőjében, mesterjelszóval (AES-256-GCM, Argon2id-vel származtatott kulccsal). A választott idő elteltével és a böngésző újraindításakor magától zárolódik.

**FELADATOK**

- A feladatok a háttérben futnak, túlélik a böngésző újraindítását, szüneteltethetők és folytathatók, és CSV-be exportálhatók.
- Az eszköztár ikonja jelzi, ha egy feladatnak szüksége van Önre.
- Több Google-fiók, Cloudflare- és Namecheap-kapcsolat egymás mellett; minden feladat megjegyzi, kihez tartozik.
- Egy titkosított biztonsági mentési fájl átviszi a Cloudflare- és Namecheap-kapcsolatait, a beállításait és a széfet egy másik böngészőbe.

A bővítmény maga semmit sem indexel, és nem tudja rávenni a Google-t, hogy indexeljen egy oldalt: erről a Google dönt. A rutinszerű kattintgatást veszi le a válláról.

**MI KÖVETKEZIK**

Tervben, dátumok nélkül: Bing Webmaster Tools és IndexNow, Yandex.Webmaster, URL-ek tömeges eltávolítása, további regisztrátorok, Bunny DNS. Az ütemterv és egy hely az Ön ötleteinek: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**A FELÜLET NYELVEI**

Angol és orosz. További nyelvek is tervben vannak.

**ADATVÉDELEM**

Nincs analitika, nincs telemetria, semmi sem tárolódik szerveren. A kérések az Ön böngészőjéből mennek a Google-hoz, a Cloudflare-hez és a Namecheap-hez, az Ön saját fiókjaival. Csak a beépített Google-klienssel történő bejelentkezés halad át az auth.webmaster.software bejelentkezési szerveren, amely semmit sem tárol. Adatvédelmi szabályzat: [webmaster.software/privacy](https://webmaster.software/privacy/)

Nyílt forráskód (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Útmutatók: [webmaster.software/guides](https://webmaster.software/guides/)
