Du har sendt inn et nettstedskart, men Search Console viser fortsatt sider som «Gjennomsøkt – for øyeblikket ikke indeksert» eller «Oppdaget – for øyeblikket ikke indeksert»? Webmaster Tools ber om indeksering av dem og validerer løsningen mens du gjør noe annet. Utvidelsen legger også til og verifiserer mange nettsteder om gangen, sender inn nettstedskart, flytter domener til Cloudflare og bytter navnetjenerne deres hos Namecheap.

Én sidestolpe for massearbeidet i webmasterkonsoller som ellers tar timevis med klikking. I dag fungerer den i Google Search Console; Bing Webmaster Tools og Yandex.Webmaster er planlagt.

**GOOGLE SEARCH CONSOLE**

- Be om indeksering av sidene Google har hoppet over. Åpne årsakssiden i rapporten «Sideindeksering» og trykk på «URLs from the reason page». Utvidelsen klikker på «Be om indeksering» for hver URL i den åpne Search Console-fanen din, holder et menneskelig tempo, tar pause ved Googles daglige kvote og trykker på «Valider løsningen» til slutt. En innlimt liste, en fil, et nettstedskart eller en eksport fra Search Console fungerer også.
- Sjekk listen før du ber om indeksering. Årsakstabellen viser det Google husker, ikke det nettstedet leverer nå: ofte en viderekobling, en 404, en side med noindex eller med canonical som peker et annet sted, et vertsnavn som ikke lenger lar seg slå opp. «Check URLs» henter hver side fra nettleseren din og merker dem Google ville avvise; «Remove from the list» tar dem ut av jobben, slik at den daglige kvoten går til sider som kan indekseres.
- Nettstedskart for mange nettsteder om gangen. Sender inn et nettstedskart for hvert nettsted ut fra én adressemal og viser hva Search Console svarer.
- Legg til og verifiser mange nettsteder om gangen. Lim inn en liste med domener: Utvidelsen legger dem til som områder i Search Console og verifiserer eierskapet med en DNS TXT-post. Med Cloudflare oppretter den posten selv og venter til Google ser den; hos alle andre DNS-leverandører viser den posten som skal legges til for hånd.

**CLOUDFLARE OG NAMECHEAP**

- Cloudflare-soner og -poster. Legger om ønskelig domenene til i Cloudflare sammen med nettstedets poster.
- Navnetjenere hos Namecheap. Med en API-nøkkel fra Namecheap bytter den samme jobben domenenes navnetjenere til Cloudflare. Først kopierer den DNS-postene for hvert domene fra Namecheap til den nye sonen, slik at nettstedet og e-posten fortsetter å fungere. Et domene der ikke alle postene kan kopieres (URL-viderekoblinger, e-postvideresending hos Namecheap), blir stående som det er, og jobbloggen sier hvorfor.
- Finn. Én tabell over alle domener som Cloudflare- og Namecheap-tilkoblingene dine ser: hvilken konto domenet ligger i, statusen og navnetjenerne. Skriv for å filtrere eller lim inn en liste med domener; åpne en sone i Cloudflare-dashbordet med ett klikk; eksporter til CSV.

**PÅLOGGINGSHVELV**

- Oppbevar brukernavn, passord og 2FA-hemmelighet for hver Google-, Cloudflare- og Namecheap-konto ved siden av kontoens tilkobling, og hent den gjeldende 2FA-koden med ett klikk.
- Krypteres i nettleseren din med et hovedpassord (AES-256-GCM, nøkkelen avledes med Argon2id). Låses automatisk etter tiden du velger og når nettleseren startes på nytt.

**JOBBER**

- Jobber kjører i bakgrunnen, overlever en omstart av nettleseren, kan settes på pause og gjenopptas og kan eksporteres til CSV.
- Ikonet i verktøylinjen viser når en jobb trenger deg.
- Flere Google-kontoer, Cloudflare- og Namecheap-tilkoblinger side om side; hver jobb husker hvem den tilhører.
- En kryptert sikkerhetskopifil flytter Cloudflare- og Namecheap-tilkoblingene dine, innstillingene og hvelvet til en annen nettleser.

Utvidelsen indekserer ingenting selv og kan ikke få Google til å indeksere en side: Det er Google som bestemmer. Den tar seg av den rutinemessige klikkingen for deg.

**VEIEN VIDERE**

Planlagt, uten datoer: Bing Webmaster Tools og IndexNow, Yandex.Webmaster, massefjerning av URL-er, flere domeneregistrarer, Bunny DNS. Veikartet og et sted for ideene dine: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**SPRÅK I GRENSESNITTET**

Engelsk og russisk. Flere språk er planlagt.

**PERSONVERN**

Ingen analyseverktøy, ingen telemetri, ingenting lagres på en server. Forespørsler går fra nettleseren din til Google, Cloudflare og Namecheap under dine egne kontoer. Bare pålogging med den innebygde Google-klienten går via påloggingsserveren auth.webmaster.software, som ikke lagrer noe. Personvernerklæring: [webmaster.software/privacy](https://webmaster.software/privacy/)

Åpen kildekode (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Veiledninger: [webmaster.software/guides](https://webmaster.software/guides/)
