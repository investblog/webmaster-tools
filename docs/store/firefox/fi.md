Olet lähettänyt sivustokartan, mutta Search Console näyttää sivuja yhä tilassa ”Indeksoitu, ei tällä hetkellä hakemistossa” tai ”Havaittu, ei tällä hetkellä hakemistossa”? Webmaster Tools pyytää niiden lisäämistä hakemistoon ja vahvistaa korjauksen sillä aikaa, kun teet jotain muuta. Laajennus myös lisää ja vahvistaa sivustoja massana, lähettää sivustokarttoja, siirtää verkkotunnuksia Cloudflareen ja vaihtaa niiden nimipalvelimet Namecheapissa.

Yksi sivupaneeli webmaster-konsolien massatöihin, jotka muuten vievät tunteja klikkailua. Tällä hetkellä se toimii Google Search Consolessa; Bing Webmaster Tools ja Yandex.Webmaster ovat suunnitteilla.

**GOOGLE SEARCH CONSOLE**

- Pyydä hakemistoon lisäämistä sivuille, jotka Google ohitti. Avaa syyn sivu Sivun hakemistoraportissa ja paina ”URLs from the reason page”. Laajennus klikkaa ”Pyydä lisäämään hakemistoon” jokaiselle URL-osoitteelle avoimessa Search Console ‑välilehdessäsi, etenee ihmisen tahtia, pitää tauon, kun Googlen päivittäinen kiintiö täyttyy, ja painaa lopuksi ”Vahvista korjaus”. Myös liitetty luettelo, tiedosto, sivustokartta tai Search Consolesta viety tiedosto käyvät.
- Tarkista luettelo ennen pyyntöjä. Syytaulukossa on se, mitä Google muistaa, ei se, mitä sivusto palauttaa nyt: usein uudelleenohjaus, 404, sivu, jossa on noindex tai canonical muualle, tai isäntänimi, joka ei enää ratkea osoitteeksi. ”Check URLs” pyytää jokaisen sivun selaimestasi ja merkitsee ne, jotka Google hylkäisi; ”Remove from the list” poistaa ne tehtävästä, jotta päivittäinen kiintiö käytetään sivuihin, jotka voidaan lisätä hakemistoon.
- Sivustokartat massana. Lähettää sivustokartan jokaiselle sivustolle yhden osoitemallin pohjalta ja näyttää, mitä Search Console vastaa.
- Lisää ja vahvista sivustoja massana. Liitä luettelo verkkotunnuksista: laajennus lisää ne Search Consoleen omaisuuksina ja vahvistaa omistajuuden DNS TXT ‑tietueella. Cloudflaren kanssa se luo tietueen itse ja odottaa, kunnes Google näkee sen; muiden DNS-palveluiden kanssa se näyttää tietueen, jonka lisäät käsin.

**CLOUDFLARE JA NAMECHEAP**

- Cloudflare-vyöhykkeet ja -tietueet. Lisää halutessasi verkkotunnukset Cloudflareen yhdessä sivuston tietueiden kanssa.
- Nimipalvelimet Namecheapissa. Namecheapin API-avaimella sama tehtävä vaihtaa verkkotunnusten nimipalvelimet Cloudflaren nimipalvelimiin. Ensin se kopioi kunkin verkkotunnuksen DNS-tietueet Namecheapista uuteen vyöhykkeeseen, jotta sivusto ja sähköposti toimivat edelleen. Verkkotunnus, jonka kaikkia tietueita ei voi kopioida (URL-uudelleenohjaukset, Namecheapin sähköpostin edelleenlähetys), jätetään ennalleen, ja tehtäväloki kertoo syyn.
- Etsi. Yksi taulukko kaikista verkkotunnuksista, jotka Cloudflare- ja Namecheap-yhteytesi näkevät: millä tilillä verkkotunnus on, sen tila ja nimipalvelimet. Suodata kirjoittamalla tai liitä luettelo verkkotunnuksista; avaa vyöhyke Cloudflaren hallintapaneelissa yhdellä klikkauksella; vie CSV-muotoon.

**KIRJAUTUMISTIETOJEN HOLVI**

- Säilytä jokaisen Google-, Cloudflare- ja Namecheap-tilin käyttäjätunnus, salasana ja 2FA-salaisuus sen yhteyden vieressä ja hae voimassa oleva 2FA-koodi yhdellä klikkauksella.
- Salataan selaimessasi pääsalasanalla (AES-256-GCM, avain johdetaan Argon2id-algoritmilla). Lukittuu itsestään valitsemasi ajan kuluttua ja selaimen uudelleenkäynnistyksessä.

**TEHTÄVÄT**

- Tehtävät suoritetaan taustalla, ne säilyvät selaimen uudelleenkäynnistyksen yli, ne voi keskeyttää ja jatkaa, ja ne voi viedä CSV-muotoon.
- Työkalupalkin kuvake näyttää, kun tehtävä tarvitsee sinua.
- Useita Google-tilejä sekä Cloudflare- ja Namecheap-yhteyksiä rinnakkain; jokainen tehtävä muistaa, kenen se on.
- Salattu varmuuskopiotiedosto siirtää Cloudflare- ja Namecheap-yhteytesi, asetukset ja holvin toiseen selaimeen.

Laajennus ei itse lisää mitään hakemistoon eikä voi saada Googlea lisäämään sivua hakemistoon: Google päättää. Se hoitaa rutiininomaisen klikkailun puolestasi.

**MITÄ SEURAAVAKSI**

Suunnitteilla, ilman päivämääriä: Bing Webmaster Tools ja IndexNow, Yandex.Webmaster, URL-osoitteiden poisto massana, useampia verkkotunnusrekisteröijiä, Bunny DNS. Tiekartta ja paikka ideoillesi: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**KÄYTTÖLIITTYMÄN KIELET**

Englanti ja venäjä. Lisää kieliä on suunnitteilla.

**TIETOSUOJA**

Ei analytiikkaa, ei telemetriaa, mitään ei säilytetä palvelimella. Pyynnöt kulkevat selaimestasi Googlelle, Cloudflarelle ja Namecheapille omilla tileilläsi. Ainoastaan kirjautuminen sisäänrakennetulla Google-asiakasohjelmalla kulkee kirjautumispalvelimen auth.webmaster.software kautta, eikä palvelin tallenna mitään. Tietosuojakäytäntö: [webmaster.software/privacy](https://webmaster.software/privacy/)

Avoin lähdekoodi (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Oppaat: [webmaster.software/guides](https://webmaster.software/guides/)
