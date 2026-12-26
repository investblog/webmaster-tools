Je hebt een sitemap ingediend, maar Search Console toont pagina's nog steeds als ‘Gecrawld - momenteel niet geïndexeerd’ of ‘Gevonden - momenteel niet geïndexeerd’? Webmaster Tools vraagt indexering voor die pagina's aan en valideert de oplossing terwijl jij iets anders doet. Daarnaast voegt het sites in bulk toe en verifieert ze, dient sitemaps in, verhuist domeinen naar Cloudflare en zet hun nameservers bij Namecheap om.

Eén zijbalk voor het bulkwerk in webmasterconsoles dat anders uren klikken kost. Op dit moment werkt het in Google Search Console; Bing Webmaster Tools en Yandex.Webmaster staan gepland.

**GOOGLE SEARCH CONSOLE**

- Indexering aanvragen voor de pagina's die Google heeft overgeslagen. Open de pagina van de reden in het rapport ‘Pagina-indexering’ en klik op ‘URLs from the reason page’. De extensie klikt voor elke URL op ‘Indexering aanvragen’ in je geopende Search Console-tabblad, houdt een menselijk tempo aan, pauzeert bij het dagelijkse quotum van Google en klikt aan het eind op ‘Oplossing valideren’. Een geplakte lijst, een bestand, een sitemap of een export uit Search Console werken ook.
- De lijst controleren vóór de aanvraag. De tabel van de reden bevat wat Google onthoudt, niet wat de site nu levert: vaak een doorverwijzing, een 404, een pagina met noindex of met een canonical naar een ander adres, een host die niet meer resolvet. ‘Check URLs’ vraagt elke pagina op vanuit je browser en markeert de pagina's die Google zou afwijzen; ‘Remove from the list’ haalt ze uit de taak, zodat het dagelijkse quotum naar pagina's gaat die geïndexeerd kunnen worden.
- Sitemaps in bulk. Dient voor elke site een sitemap in op basis van één adressjabloon en toont wat Search Console terugmeldt.
- Sites in bulk toevoegen en verifiëren. Plak een lijst met domeinen: de extensie voegt ze toe als Search Console-property's en verifieert het eigendom met een DNS TXT-record. Met Cloudflare maakt ze het record zelf aan en wacht ze tot Google het ziet; bij elke andere DNS-host toont ze het record dat je handmatig moet toevoegen.

**CLOUDFLARE EN NAMECHEAP**

- Cloudflare-zones en -records. Voegt de domeinen desgewenst toe aan Cloudflare, samen met de records van de site.
- Nameservers bij Namecheap. Met een Namecheap-API-sleutel zet dezelfde taak de nameservers van de domeinen om naar Cloudflare. Eerst kopieert ze de DNS-records van elk domein van Namecheap naar de nieuwe zone, zodat de site en de e-mail blijven werken. Een domein waarvan niet alle records gekopieerd kunnen worden (URL-doorverwijzingen, e-maildoorsturing van Namecheap), blijft ongemoeid, en het taaklog vermeldt waarom.
- Zoeken. Eén tabel met alle domeinen die je Cloudflare- en Namecheap-koppelingen zien: in welk account ze staan, hun status en nameservers. Typ om te filteren of plak een lijst met domeinen; open een zone met één klik in het Cloudflare-dashboard; exporteer naar CSV.

**KLUIS VOOR INLOGGEGEVENS**

- Bewaar de gebruikersnaam, het wachtwoord en het 2FA-geheim van elk Google-, Cloudflare- en Namecheap-account naast de bijbehorende koppeling, en haal de actuele 2FA-code op met één klik.
- Versleuteld in je browser met een hoofdwachtwoord (AES-256-GCM, sleutel afgeleid met Argon2id). Vergrendelt zichzelf na de tijd die jij kiest en bij een herstart van de browser.

**TAKEN**

- Taken draaien op de achtergrond, overleven een herstart van de browser, kunnen worden gepauzeerd en hervat, en zijn te exporteren naar CSV.
- Het pictogram in de werkbalk laat zien wanneer een taak jou nodig heeft.
- Meerdere Google-accounts en Cloudflare- en Namecheap-koppelingen naast elkaar; elke taak onthoudt van wie ze is.
- Een versleuteld back-upbestand verhuist je Cloudflare- en Namecheap-koppelingen, instellingen en de kluis naar een andere browser.

De extensie indexeert zelf niets en kan Google niet dwingen een pagina te indexeren: dat beslist Google. Ze neemt je het routinematige klikwerk uit handen.

**WAT KOMT ER NOG**

Gepland, nog zonder datum: Bing Webmaster Tools en IndexNow, Yandex.Webmaster, URL's in bulk verwijderen, meer registrars, Bunny DNS. De roadmap en een plek voor je ideeën: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**INTERFACETALEN**

Engels en Russisch. Meer talen zijn gepland.

**PRIVACY**

Geen analytics, geen telemetrie, niets opgeslagen op een server. Verzoeken gaan vanuit je browser naar Google, Cloudflare en Namecheap onder je eigen accounts. Alleen inloggen met de ingebouwde Google-client loopt via de inlogserver auth.webmaster.software, die niets opslaat. Privacybeleid: [webmaster.software/privacy](https://webmaster.software/privacy/)

Open source (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Handleidingen: [webmaster.software/guides](https://webmaster.software/guides/)
