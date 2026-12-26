Hai inviato una sitemap, eppure Search Console mostra ancora pagine come «Pagina scansionata, ma attualmente non indicizzata» o «Rilevata, ma attualmente non indicizzata»? Webmaster Tools ne richiede l'indicizzazione e ne convalida la correzione mentre tu fai altro. Inoltre aggiunge e verifica siti in blocco, invia sitemap, sposta domini su Cloudflare e ne cambia i nameserver su Namecheap.

Un'unica barra laterale per il lavoro in blocco nelle console per webmaster, che altrimenti richiede ore di clic. Oggi funziona in Google Search Console; Bing Webmaster Tools e Yandex.Webmaster sono in programma.

**GOOGLE SEARCH CONSOLE**

- Richiedi l'indicizzazione delle pagine che Google ha saltato. Apri la pagina del motivo nel report «Indicizzazione delle pagine» e premi «URLs from the reason page». L'estensione fa clic su «Richiesta di indicizzazione» per ogni URL nella scheda di Search Console aperta, a ritmo umano, si ferma alla quota giornaliera di Google e alla fine preme «Convalida correzione». Vanno bene anche un elenco incollato, un file, una sitemap o un'esportazione di Search Console.
- Controlla l'elenco prima della richiesta. La tabella del motivo contiene ciò che Google ricorda, non ciò che il sito serve oggi: spesso un reindirizzamento, un 404, una pagina con noindex o con il canonical che punta a un altro indirizzo, un host che non si risolve più. «Check URLs» interroga ogni pagina dal tuo browser e segna quelle che Google rifiuterebbe; «Remove from the list» le toglie dall'attività, così la quota giornaliera va alle pagine che possono essere indicizzate.
- Sitemap in blocco. Invia una sitemap per ogni sito a partire da un unico modello di indirizzo e mostra la risposta di Search Console.
- Aggiungi e verifica siti in blocco. Incolla un elenco di domini: l'estensione li aggiunge come proprietà di Search Console e verifica che tu ne sia il proprietario con un record DNS TXT. Con Cloudflare crea il record da sola e aspetta che Google lo veda; con qualsiasi altro provider DNS mostra il record da aggiungere a mano.

**CLOUDFLARE E NAMECHEAP**

- Zone e record Cloudflare. Se vuoi, aggiunge i domini a Cloudflare insieme ai record del sito.
- Nameserver su Namecheap. Con una chiave API di Namecheap, la stessa attività sposta i nameserver dei domini su Cloudflare. Prima copia i record DNS di ogni dominio da Namecheap alla nuova zona, così sito e posta continuano a funzionare. Un dominio i cui record non si possono copiare tutti (reindirizzamenti URL, inoltro email di Namecheap) resta com'è, e il log dell'attività spiega perché.
- Ricerca. Un'unica tabella di tutti i domini che vedono le tue connessioni Cloudflare e Namecheap: l'account in cui si trova ciascuno, il suo stato e i nameserver. Digita per filtrare o incolla un elenco di domini; apri una zona nella dashboard di Cloudflare con un clic; esporta in CSV.

**CASSAFORTE DELLE CREDENZIALI**

- Conserva login, password e segreto 2FA di ogni account Google, Cloudflare e Namecheap accanto alla sua connessione e ottieni il codice 2FA corrente con un clic.
- Cifrata nel tuo browser con una password principale (AES-256-GCM, chiave derivata con Argon2id). Si blocca da sola dopo il tempo che scegli e al riavvio del browser.

**ATTIVITÀ**

- Le attività girano in background, sopravvivono al riavvio del browser, si possono mettere in pausa, riprendere ed esportare in CSV.
- L'icona nella barra degli strumenti segnala quando un'attività ha bisogno di te.
- Più account Google e connessioni Cloudflare e Namecheap affiancati; ogni attività ricorda a chi appartiene.
- Un file di backup cifrato trasferisce le tue connessioni Cloudflare e Namecheap, le impostazioni e la cassaforte in un altro browser.

L'estensione non indicizza nulla da sé e non può costringere Google a indicizzare una pagina: decide Google. Ti toglie di mano i clic ripetitivi.

**PROSSIMAMENTE**

In programma, senza date: Bing Webmaster Tools e IndexNow, Yandex.Webmaster, rimozione di URL in blocco, altri registrar, Bunny DNS. La roadmap e uno spazio per le tue idee: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**LINGUE DELL'INTERFACCIA**

Inglese e russo. Sono in programma altre lingue.

**PRIVACY**

Nessuna statistica di utilizzo, nessuna telemetria, niente conservato su un server. Le richieste vanno dal tuo browser a Google, Cloudflare e Namecheap con i tuoi account. Solo l'accesso con il client Google integrato passa per il server di accesso auth.webmaster.software, che non memorizza nulla. Informativa sulla privacy: [webmaster.software/privacy](https://webmaster.software/privacy/)

Open source (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guide: [webmaster.software/guides](https://webmaster.software/guides/)
