Ați trimis un sitemap, dar Search Console încă afișează pagini ca „Accesată cu crawlere – momentan neindexată” sau „Descoperită – momentan neindexată”? Webmaster Tools solicită indexarea lor și validează remedierea în timp ce dumneavoastră vă ocupați de altceva. De asemenea, adaugă și verifică site-uri în masă, trimite sitemapuri, mută domenii în Cloudflare și le schimbă serverele de nume la Namecheap.

O singură bară laterală pentru munca în masă din consolele pentru webmasteri, care altfel înseamnă ore întregi de clicuri. Momentan funcționează în Google Search Console; Bing Webmaster Tools și Yandex.Webmaster sunt planificate.

**GOOGLE SEARCH CONSOLE**

- Solicitați indexarea paginilor pe care Google le-a omis. Deschideți pagina motivului în raportul „Indexarea paginilor” și apăsați „URLs from the reason page”. Extensia dă clic pe „Solicitați indexarea” pentru fiecare URL în fila Search Console deschisă de dumneavoastră, păstrează un ritm uman, face o pauză la atingerea cotei zilnice a Google și, la final, apasă „Validați remedierea”. Funcționează și o listă lipită, un fișier, un sitemap sau un export din Search Console.
- Verificați lista înainte de solicitare. Tabelul motivului conține ceea ce își amintește Google, nu ceea ce servește site-ul acum: adesea o redirecționare, un 404, o pagină cu noindex sau cu canonical către altă adresă, un host care nu se mai rezolvă. „Check URLs” solicită fiecare pagină din browserul dumneavoastră și le marchează pe cele pe care Google le-ar respinge; „Remove from the list” le scoate din sarcină, astfel încât cota zilnică să fie folosită pentru paginile care pot fi indexate.
- Sitemapuri în masă. Trimite câte un sitemap pentru fiecare site, pe baza unui singur șablon de adresă, și arată ce răspunde Search Console.
- Adăugați și verificați site-uri în masă. Lipiți o listă de domenii: extensia le adaugă ca proprietăți Search Console și verifică dreptul de proprietate printr-o înregistrare DNS TXT. Cu Cloudflare, creează singură înregistrarea și așteaptă până când Google o vede; la orice alt furnizor DNS, afișează înregistrarea pe care trebuie să o adăugați manual.

**CLOUDFLARE ȘI NAMECHEAP**

- Zone și înregistrări Cloudflare. Opțional, adaugă domeniile în Cloudflare împreună cu înregistrările site-ului.
- Servere de nume la Namecheap. Cu o cheie API Namecheap, aceeași sarcină comută serverele de nume ale domeniilor pe Cloudflare. Mai întâi copiază înregistrările DNS ale fiecărui domeniu de la Namecheap în noua zonă, astfel încât site-ul și e-mailul să funcționeze în continuare. Un domeniu ale cărui înregistrări nu pot fi copiate toate (redirecționări URL, redirecționarea e-mailului de la Namecheap) este lăsat așa cum este, iar jurnalul sarcinii explică de ce.
- Căutare. Un singur tabel cu toate domeniile pe care le văd conexiunile dumneavoastră Cloudflare și Namecheap: ce cont deține fiecare domeniu, starea și serverele de nume ale acestuia. Tastați pentru a filtra sau lipiți o listă de domenii; deschideți o zonă în tabloul de bord Cloudflare cu un singur clic; exportați în CSV.

**SEIF PENTRU DATELE DE CONECTARE**

- Păstrați numele de utilizator, parola și secretul 2FA ale fiecărui cont Google, Cloudflare și Namecheap lângă conexiunea acestuia și obțineți codul 2FA curent cu un singur clic.
- Criptat în browserul dumneavoastră cu o parolă principală (AES-256-GCM, cheie derivată cu Argon2id). Se blochează singur după intervalul pe care îl alegeți și la repornirea browserului.

**SARCINI**

- Sarcinile rulează în fundal, rezistă la repornirea browserului, pot fi întrerupte și reluate și se pot exporta în CSV.
- Pictograma din bara de instrumente arată când o sarcină are nevoie de dumneavoastră.
- Mai multe conturi Google și conexiuni Cloudflare și Namecheap, laolaltă; fiecare sarcină ține minte cui aparține.
- Un fișier de backup criptat mută conexiunile dumneavoastră Cloudflare și Namecheap, setările și seiful într-un alt browser.

Extensia nu indexează nimic singură și nu poate face ca Google să indexeze o pagină: decide Google. Ea vă scutește de clicurile de rutină.

**CE URMEAZĂ**

Planificate, fără date stabilite: Bing Webmaster Tools și IndexNow, Yandex.Webmaster, eliminarea în masă a URL-urilor, mai mulți registratori de domenii, Bunny DNS. Foaia de parcurs și un loc pentru ideile dumneavoastră: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**LIMBILE INTERFEȚEI**

Engleză și rusă. Sunt planificate și alte limbi.

**CONFIDENȚIALITATE**

Fără servicii de analiză, fără telemetrie, nimic stocat pe un server. Cererile merg din browserul dumneavoastră către Google, Cloudflare și Namecheap, prin propriile dumneavoastră conturi. Doar conectarea cu clientul Google încorporat trece prin serverul de conectare auth.webmaster.software, care nu stochează nimic. Politica de confidențialitate: [webmaster.software/privacy](https://webmaster.software/privacy/)

Cod sursă deschis (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Ghiduri: [webmaster.software/guides](https://webmaster.software/guides/)
