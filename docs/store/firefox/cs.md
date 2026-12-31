Odeslali jste soubor Sitemap, a Search Console přesto u stránek uvádí „Procházeno – momentálně neindexováno“ nebo „Objeveno – momentálně neindexováno“? Webmaster Tools pro ně požádá o indexování a spustí ověření opravy, zatímco se věnujete něčemu jinému. Kromě toho hromadně přidává a ověřuje weby, odesílá soubory Sitemap, přesouvá domény do Cloudflare a přepíná jejich jmenné servery u Namecheap.

Jeden postranní panel pro hromadnou práci ve webmasterských konzolích, která jinak zabere hodiny klikání. Nyní funguje v Google Search Console; Bing Webmaster Tools a Yandex.Webmaster jsou v plánu.

**GOOGLE SEARCH CONSOLE**

- Žádost o indexování stránek, které Google vynechal. V přehledu „Indexování stránek“ otevřete stránku daného důvodu a klikněte na „URLs from the reason page“. Rozšíření ve vaší otevřené kartě Search Console klikne u každé adresy URL na „Požádat o indexování“, drží lidské tempo, při dosažení denní kvóty Googlu se pozastaví a na konci klikne na „Ověřit opravu“. Funguje také vložený seznam, soubor, soubor Sitemap nebo export ze Search Console.
- Kontrola seznamu před žádostí. Tabulka důvodu obsahuje to, co si pamatuje Google, ne to, co web vrací nyní: často přesměrování, chybu 404, stránku s noindex nebo s canonical odkazujícím jinam, hostitele, jehož název už nelze přeložit. „Check URLs“ si každou stránku vyžádá z vašeho prohlížeče a označí ty, které by Google odmítl; „Remove from the list“ je z úlohy odebere, takže denní kvóta připadne stránkám, které lze indexovat.
- Hromadné odesílání souborů Sitemap. Odešle soubor Sitemap pro každý web podle jedné šablony adresy a zobrazí, co Search Console vrátí.
- Hromadné přidání a ověření webů. Vložte seznam domén: rozšíření je přidá jako služby Search Console a ověří vlastnictví záznamem DNS TXT. S Cloudflare vytvoří záznam samo a počká, až ho Google uvidí; u jakéhokoli jiného poskytovatele DNS zobrazí záznam, který přidáte ručně.

**CLOUDFLARE A NAMECHEAP**

- Zóny a záznamy Cloudflare. Volitelně přidá domény do Cloudflare spolu se záznamy webu.
- Jmenné servery u Namecheap. S klíčem API Namecheap tatáž úloha přepne jmenné servery domén na Cloudflare. Nejprve zkopíruje záznamy DNS každé domény z Namecheap do nové zóny, aby web i e-mail dál fungovaly. Doména, jejíž záznamy nelze zkopírovat všechny (přesměrování URL, přeposílání e-mailů u Namecheap), zůstane beze změny a protokol úlohy uvede proč.
- Hledání. Jedna tabulka všech domén, které vidí vaše připojení Cloudflare a Namecheap: ve kterém účtu doména je, její stav a jmenné servery. Pište pro filtrování nebo vložte seznam domén; zónu otevřete v řídicím panelu Cloudflare jedním kliknutím; export do CSV.

**TREZOR PŘIHLAŠOVACÍCH ÚDAJŮ**

- Uchovávejte přihlašovací jméno, heslo a tajný klíč 2FA každého účtu Google, Cloudflare a Namecheap hned u jeho připojení a aktuální kód 2FA získejte jedním kliknutím.
- Šifrováno ve vašem prohlížeči pod hlavním heslem (AES-256-GCM, klíč odvozený pomocí Argon2id). Uzamkne se samo po vámi zvolené době a při restartu prohlížeče.

**ÚLOHY**

- Úlohy běží na pozadí, přečkají restart prohlížeče, lze je pozastavit, pokračovat v nich a exportovat je do CSV.
- Ikona na panelu nástrojů ukáže, když vás úloha potřebuje.
- Několik účtů Google, připojení Cloudflare a Namecheap vedle sebe; každá úloha si pamatuje, komu patří.
- Šifrovaný záložní soubor přenese vaše připojení Cloudflare a Namecheap, nastavení i trezor do jiného prohlížeče.

Rozšíření samo nic neindexuje a nemůže Google přimět, aby stránku indexoval: rozhoduje Google. Sejme z vás rutinní klikání.

**CO BUDE DÁL**

Plánováno, bez termínů: Bing Webmaster Tools a IndexNow, Yandex.Webmaster, hromadné odstraňování URL, další registrátoři, Bunny DNS. Plán vývoje a místo pro vaše nápady: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**JAZYKY ROZHRANÍ**

Angličtina a ruština. Další jazyky jsou v plánu.

**SOUKROMÍ**

Žádná analytika, žádná telemetrie, nic se neukládá na server. Požadavky jdou z vašeho prohlížeče do Googlu, Cloudflare a Namecheap pod vašimi vlastními účty. Pouze přihlášení přes vestavěného klienta Google prochází přihlašovacím serverem auth.webmaster.software, který nic neukládá. Zásady ochrany soukromí: [webmaster.software/privacy](https://webmaster.software/privacy/)

Open source (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Návody: [webmaster.software/guides](https://webmaster.software/guides/)
