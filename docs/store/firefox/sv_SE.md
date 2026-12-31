Du har skickat in en webbplatskarta, men Search Console listar ändå sidor som ”Genomsökt – inte indexerad för närvarande” eller ”Upptäckt – inte indexerad för närvarande”? Webmaster Tools begär indexering av dem och verifierar åtgärden medan du gör något annat. Tillägget lägger också till och verifierar webbplatser i bulk, skickar in webbplatskartor, flyttar domäner till Cloudflare och byter deras namnservrar hos Namecheap.

En sidopanel för bulkarbetet i webmasterkonsoler som annars tar timmar av klickande. I dag fungerar den i Google Search Console; Bing Webmaster Tools och Yandex.Webmaster är planerade.

**GOOGLE SEARCH CONSOLE**

- Begär indexering av sidorna som Google har hoppat över. Öppna orsakens sida i rapporten om sidindexering och tryck på ”URLs from the reason page”. Tillägget klickar på ”Begär indexering” för varje webbadress i din öppna Search Console-flik, håller ett mänskligt tempo, pausar vid Googles dagliga kvot och trycker på ”Verifiera att åtgärder vidtagits” i slutet. En inklistrad lista, en fil, en webbplatskarta eller en export från Search Console fungerar också.
- Kontrollera listan innan du begär indexering. Orsakstabellen visar det som Google minns, inte det som webbplatsen levererar nu: ofta en omdirigering, en 404, en sida med noindex eller med en canonical som pekar någon annanstans, ett värdnamn som inte längre går att slå upp. ”Check URLs” hämtar varje sida från din webbläsare och markerar de sidor som Google skulle avvisa; ”Remove from the list” tar bort dem från jobbet, så att den dagliga kvoten går till sidor som kan indexeras.
- Webbplatskartor i bulk. Skickar in en webbplatskarta för varje webbplats utifrån en enda adressmall och visar vad Search Console svarar.
- Lägg till och verifiera webbplatser i bulk. Klistra in en lista med domäner: tillägget lägger till dem som egendomar i Search Console och verifierar ägarskapet med en DNS TXT-post. Med Cloudflare skapar det posten själv och väntar tills Google ser den; hos alla andra DNS-leverantörer visar det posten som du lägger till för hand.

**CLOUDFLARE OCH NAMECHEAP**

- Cloudflare-zoner och poster. Lägger, om du vill, till domänerna i Cloudflare tillsammans med webbplatsens poster.
- Namnservrar hos Namecheap. Med en API-nyckel från Namecheap byter samma jobb domänernas namnservrar till Cloudflare. Först kopierar det varje domäns DNS-poster från Namecheap till den nya zonen, så att webbplatsen och e-posten fortsätter att fungera. En domän vars poster inte alla kan kopieras (URL-omdirigeringar, Namecheaps vidarebefordran av e-post) lämnas som den är, och jobbloggen anger varför.
- Hitta. En tabell över alla domäner som dina Cloudflare- och Namecheap-anslutningar ser: vilket konto domänen ligger i, dess status och namnservrar. Skriv för att filtrera eller klistra in en lista med domäner; öppna en zon i Cloudflares instrumentpanel med ett klick; exportera till CSV.

**INLOGGNINGSVALV**

- Spara inloggning, lösenord och 2FA-hemlighet för varje Google-, Cloudflare- och Namecheap-konto bredvid dess anslutning, och hämta den aktuella 2FA-koden med ett klick.
- Krypteras i din webbläsare med ett huvudlösenord (AES-256-GCM, nyckeln härleds med Argon2id). Låses automatiskt efter den tid du väljer och när webbläsaren startas om.

**JOBB**

- Jobb körs i bakgrunden, klarar en omstart av webbläsaren, kan pausas och återupptas och kan exporteras till CSV.
- Ikonen i verktygsfältet visar när ett jobb behöver dig.
- Flera Google-konton, Cloudflare- och Namecheap-anslutningar sida vid sida; varje jobb minns vems det är.
- En krypterad säkerhetskopia i en fil flyttar dina Cloudflare- och Namecheap-anslutningar, inställningar och valvet till en annan webbläsare.

Tillägget indexerar ingenting självt och kan inte få Google att indexera en sida: det är Google som bestämmer. Det tar hand om det rutinmässiga klickandet åt dig.

**NÄSTA STEG**

Planerat, utan datum: Bing Webmaster Tools och IndexNow, Yandex.Webmaster, borttagning av webbadresser i bulk, fler domänregistratorer, Bunny DNS. Färdplanen och en plats för dina idéer: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**SPRÅK I GRÄNSSNITTET**

Engelska och ryska. Fler språk planeras.

**INTEGRITET**

Inga analysverktyg, ingen telemetri, inget sparas på någon server. Förfrågningar går från din webbläsare till Google, Cloudflare och Namecheap under dina egna konton. Endast inloggning med den inbyggda Google-klienten går via inloggningsservern auth.webmaster.software, som inte sparar något. Integritetspolicy: [webmaster.software/privacy](https://webmaster.software/privacy/)

Öppen källkod (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guider: [webmaster.software/guides](https://webmaster.software/guides/)
