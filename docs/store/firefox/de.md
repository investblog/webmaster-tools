Sie haben eine Sitemap eingereicht, und trotzdem führt die Search Console Seiten als „Gecrawlt – zurzeit nicht indexiert“ oder „Gefunden – zurzeit nicht indexiert“? Webmaster Tools beantragt für sie die Indexierung und startet die Überprüfung der Fehlerbehebung, während Sie etwas anderes erledigen. Außerdem fügt es Websites gesammelt hinzu und bestätigt sie, reicht Sitemaps ein, zieht Domains zu Cloudflare um und stellt ihre Nameserver bei Namecheap um.

Eine Sidebar für die Massenarbeit in Webmaster-Konsolen, die sonst stundenlanges Klicken kostet. Derzeit funktioniert sie in der Google Search Console; Bing Webmaster Tools und Yandex.Webmaster sind geplant.

**GOOGLE SEARCH CONSOLE**

- Indexierung für die Seiten beantragen, die Google ausgelassen hat. Öffnen Sie im Bericht „Seitenindexierung“ die Seite des Grundes und klicken Sie auf „URLs from the reason page“. Die Erweiterung klickt in Ihrem geöffneten Search-Console-Tab für jede URL auf „Indexierung beantragen“, hält ein menschliches Tempo, pausiert beim Tageskontingent von Google und klickt am Ende auf „Fehlerbehebung überprüfen“. Eine eingefügte Liste, eine Datei, eine Sitemap oder ein Search-Console-Export funktionieren ebenfalls.
- Die Liste vor dem Antrag prüfen. In der Tabelle zum Grund steht, was Google sich gemerkt hat, nicht was die Website heute ausliefert: oft eine Weiterleitung, ein 404, eine Seite mit noindex oder mit einem Canonical auf eine andere Adresse, ein Host, der sich nicht mehr auflösen lässt. „Check URLs“ ruft jede Seite aus Ihrem Browser ab und markiert die, die Google ablehnen würde; „Remove from the list“ nimmt sie aus dem Job, damit das Tageskontingent an Seiten geht, die indexiert werden können.
- Sitemaps gesammelt einreichen. Reicht für jede Website eine Sitemap nach einer einzigen Adressvorlage ein und zeigt, was die Search Console zurückmeldet.
- Websites gesammelt hinzufügen und bestätigen. Fügen Sie eine Liste von Domains ein: Die Erweiterung legt sie als Search-Console-Properties an und bestätigt die Inhaberschaft per DNS-TXT-Eintrag. Mit Cloudflare erstellt sie den Eintrag selbst und wartet, bis Google ihn sieht; bei jedem anderen DNS-Anbieter zeigt sie den Eintrag an, den Sie von Hand hinzufügen.

**CLOUDFLARE UND NAMECHEAP**

- Cloudflare-Zonen und -Einträge. Fügt die Domains auf Wunsch zusammen mit den Einträgen der Website zu Cloudflare hinzu.
- Nameserver bei Namecheap. Mit einem Namecheap-API-Schlüssel stellt derselbe Job die Nameserver der Domains auf Cloudflare um. Zuerst kopiert er die DNS-Einträge jeder Domain von Namecheap in die neue Zone, damit Website und E-Mail weiter funktionieren. Eine Domain, deren Einträge sich nicht alle kopieren lassen (URL-Weiterleitungen, E-Mail-Weiterleitung von Namecheap), bleibt unverändert, und das Job-Protokoll nennt den Grund.
- Suchen. Eine Tabelle aller Domains, die Ihre Cloudflare- und Namecheap-Verbindungen sehen: in welchem Konto die Domain liegt, ihr Status und ihre Nameserver. Zum Filtern tippen oder eine Liste von Domains einfügen; eine Zone mit einem Klick im Cloudflare-Dashboard öffnen; Export als CSV.

**LOGIN-TRESOR**

- Bewahren Sie Login, Passwort und 2FA-Geheimnis jedes Google-, Cloudflare- und Namecheap-Kontos direkt bei seiner Verbindung auf und holen Sie sich den aktuellen 2FA-Code mit einem Klick.
- Verschlüsselt in Ihrem Browser mit einem Master-Passwort (AES-256-GCM, Schlüssel per Argon2id abgeleitet). Sperrt sich nach der von Ihnen gewählten Zeit und beim Neustart des Browsers selbst.

**JOBS**

- Jobs laufen im Hintergrund, überstehen einen Neustart des Browsers, lassen sich pausieren, fortsetzen und als CSV exportieren.
- Das Symbol in der Symbolleiste zeigt an, wenn ein Job Sie braucht.
- Mehrere Google-Konten, Cloudflare- und Namecheap-Verbindungen nebeneinander; jeder Job weiß, zu wem er gehört.
- Eine verschlüsselte Sicherungsdatei überträgt Ihre Cloudflare- und Namecheap-Verbindungen, Einstellungen und den Tresor in einen anderen Browser.

Die Erweiterung indexiert selbst nichts und kann Google nicht zwingen, eine Seite zu indexieren: Das entscheidet Google. Sie nimmt Ihnen das routinemäßige Klicken ab.

**WIE ES WEITERGEHT**

Geplant, ohne Termine: Bing Webmaster Tools und IndexNow, Yandex.Webmaster, Massenentfernung von URLs, weitere Registrare, Bunny DNS. Die Roadmap und ein Ort für Ihre Ideen: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**SPRACHEN DER OBERFLÄCHE**

Englisch und Russisch. Weitere Sprachen sind geplant.

**DATENSCHUTZ**

Keine Analytics, keine Telemetrie, nichts wird auf einem Server gespeichert. Anfragen gehen von Ihrem Browser an Google, Cloudflare und Namecheap, unter Ihren eigenen Konten. Nur die Anmeldung mit dem integrierten Google-Client läuft über den Anmeldeserver auth.webmaster.software, der nichts speichert. Datenschutzerklärung: [webmaster.software/privacy](https://webmaster.software/privacy/)

Open Source (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Anleitungen: [webmaster.software/guides](https://webmaster.software/guides/)
