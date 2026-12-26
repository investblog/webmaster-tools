Mapa witryny została przesłana, a Search Console wciąż pokazuje strony jako „Strona zeskanowana, ale jeszcze niezindeksowana” lub „Strona wykryta – obecnie niezindeksowana”? Webmaster Tools poprosi o ich zindeksowanie i sprawdzi poprawkę, a Ty w tym czasie zajmiesz się czymś innym. Do tego masowo doda i zweryfikuje witryny, prześle mapy witryn, przeniesie domeny do Cloudflare i przełączy ich serwery nazw w Namecheap.

Jeden panel boczny do masowej pracy w konsolach dla webmasterów, która inaczej zajmuje godziny klikania. Obecnie działa w Google Search Console; Bing Webmaster Tools i Yandex.Webmaster są w planach.

**GOOGLE SEARCH CONSOLE**

- Prośby o zindeksowanie stron, które Google pominął. Otwórz stronę przyczyny w raporcie „Indeksowanie stron” i kliknij „URLs from the reason page”. Rozszerzenie klika „Poproś o zindeksowanie” dla każdego adresu URL w otwartej karcie Search Console, w ludzkim tempie, zatrzymuje się po wyczerpaniu dziennego limitu Google, a na końcu klika „Sprawdź poprawkę”. Można też użyć wklejonej listy, pliku, mapy witryny lub eksportu z Search Console.
- Sprawdzenie listy przed prośbą. Tabela przyczyny zawiera to, co pamięta Google, a nie to, co strona serwuje dziś: często przekierowanie, błąd 404, stronę z noindex lub z adresem kanonicznym wskazującym gdzie indziej, host, który już się nie rozwiązuje. „Check URLs” odpytuje każdą stronę z Twojej przeglądarki i oznacza te, które Google by odrzucił; „Remove from the list” usuwa je z zadania, więc dzienny limit idzie na strony, które da się zindeksować.
- Masowe przesyłanie map witryn. Przesyła mapę witryny dla każdej witryny według jednego szablonu adresu i pokazuje, co odpowiedział Search Console.
- Masowe dodawanie i weryfikacja witryn. Wklej listę domen: rozszerzenie doda je jako usługi w Search Console i potwierdzi prawo własności rekordem TXT w DNS. Z Cloudflare samo utworzy rekord i poczeka, aż Google go zobaczy; przy każdym innym dostawcy DNS pokaże rekord do dodania ręcznie.

**CLOUDFLARE I NAMECHEAP**

- Strefy i rekordy Cloudflare. Opcjonalnie doda domeny do Cloudflare razem z rekordami witryny.
- Serwery nazw w Namecheap. Z kluczem API Namecheap to samo zadanie przełączy serwery nazw domen na Cloudflare. Najpierw skopiuje rekordy DNS każdej domeny z Namecheap do nowej strefy, aby witryna i poczta działały dalej. Domena, której rekordów nie da się skopiować w całości (przekierowania URL, przekazywanie poczty Namecheap), pozostaje bez zmian, a dziennik zadania podaje przyczynę.
- Wyszukiwanie. Jedna tabela wszystkich domen widocznych dla Twoich połączeń z Cloudflare i Namecheap: na którym koncie jest domena, jej stan i serwery nazw. Filtruj w trakcie pisania lub wklej listę domen; otwórz strefę w panelu Cloudflare jednym kliknięciem; eksportuj do CSV.

**SEJF NA DANE LOGOWANIA**

- Przechowuj login, hasło i sekret 2FA każdego konta Google, Cloudflare i Namecheap obok jego połączenia i pobieraj bieżący kod 2FA jednym kliknięciem.
- Szyfrowane w Twojej przeglądarce hasłem głównym (AES-256-GCM, klucz wyprowadzany przez Argon2id). Blokuje się samo po wybranym czasie i po ponownym uruchomieniu przeglądarki.

**ZADANIA**

- Zadania działają w tle, przetrwają ponowne uruchomienie przeglądarki, można je wstrzymywać i wznawiać oraz eksportować do CSV.
- Ikona na pasku narzędzi pokazuje, kiedy zadanie czeka na Ciebie.
- Kilka kont Google oraz połączeń z Cloudflare i Namecheap obok siebie; każde zadanie pamięta, do kogo należy.
- Zaszyfrowany plik kopii zapasowej przenosi połączenia z Cloudflare i Namecheap, ustawienia i sejf do innej przeglądarki.

Samo rozszerzenie niczego nie indeksuje i nie może zmusić Google do zindeksowania strony: decyduje Google. Zdejmuje z Ciebie rutynowe klikanie.

**CO DALEJ**

W planach, bez terminów: Bing Webmaster Tools i IndexNow, Yandex.Webmaster, masowe usuwanie adresów URL, kolejni rejestratorzy, Bunny DNS. Plan rozwoju i miejsce na Twoje pomysły: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**JĘZYKI INTERFEJSU**

Angielski i rosyjski. Kolejne języki są w planach.

**PRYWATNOŚĆ**

Bez analityki, bez telemetrii, nic nie jest przechowywane na serwerze. Żądania idą z Twojej przeglądarki do Google, Cloudflare i Namecheap w ramach Twoich własnych kont. Tylko logowanie wbudowanym klientem Google przechodzi przez serwer logowania auth.webmaster.software, który niczego nie przechowuje. Polityka prywatności: [webmaster.software/privacy](https://webmaster.software/privacy/)

Otwarty kod (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Poradniki: [webmaster.software/guides](https://webmaster.software/guides/)
