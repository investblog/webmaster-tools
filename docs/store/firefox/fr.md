Vous avez soumis un sitemap, et pourtant la Search Console affiche toujours des pages comme « Explorée, actuellement non indexée » ou « Détectée, actuellement non indexée » ? Webmaster Tools demande leur indexation et lance la validation de la correction pendant que vous faites autre chose. Il ajoute et valide aussi des sites en masse, soumet des sitemaps, transfère des domaines vers Cloudflare et change leurs serveurs de noms chez Namecheap.

Une seule barre latérale pour le travail en masse dans les consoles pour webmasters, qui demande sinon des heures de clics. Aujourd'hui, elle fonctionne dans Google Search Console ; Bing Webmaster Tools et Yandex.Webmaster sont prévus.

**GOOGLE SEARCH CONSOLE**

- Demandez l'indexation des pages que Google a laissées de côté. Ouvrez la page du motif dans le rapport « Indexation des pages » et cliquez sur « URLs from the reason page ». L'extension clique sur « Demander une indexation » pour chaque URL dans votre onglet Search Console ouvert, à un rythme humain, se met en pause au quota quotidien de Google et clique sur « Valider la correction » à la fin. Une liste collée, un fichier, un sitemap ou un export de la Search Console fonctionnent aussi.
- Vérifiez la liste avant de demander. Le tableau du motif contient ce dont Google se souvient, pas ce que le site sert aujourd'hui : souvent une redirection, une 404, une page en noindex ou dont l'URL canonique pointe ailleurs, un hôte qui ne se résout plus. « Check URLs » interroge chaque page depuis votre navigateur et signale celles que Google refuserait ; « Remove from the list » les retire de la tâche, pour que le quota quotidien aille aux pages qui peuvent être indexées.
- Sitemaps en masse. Soumet un sitemap pour chaque site à partir d'un seul modèle d'adresse et affiche ce que la Search Console renvoie.
- Ajout et validation de sites en masse. Collez une liste de domaines : l'extension les ajoute comme propriétés Search Console et prouve que vous en êtes propriétaire avec un enregistrement DNS TXT. Avec Cloudflare, elle crée l'enregistrement elle-même et attend que Google le voie ; avec tout autre hébergeur DNS, elle affiche l'enregistrement à ajouter à la main.

**CLOUDFLARE ET NAMECHEAP**

- Zones et enregistrements Cloudflare. Ajoute en option les domaines à Cloudflare avec les enregistrements du site.
- Serveurs de noms chez Namecheap. Avec une clé API Namecheap, la même tâche bascule les serveurs de noms des domaines vers Cloudflare. Elle copie d'abord les enregistrements DNS de chaque domaine depuis Namecheap vers la nouvelle zone, pour que le site et la messagerie continuent de fonctionner. Un domaine dont les enregistrements ne peuvent pas tous être copiés (redirections d'URL, transfert d'e-mails Namecheap) reste tel quel, et le journal de la tâche indique pourquoi.
- Recherche. Un seul tableau de tous les domaines que voient vos connexions Cloudflare et Namecheap : le compte qui détient chacun, son état et ses serveurs de noms. Tapez pour filtrer ou collez une liste de domaines ; ouvrez une zone dans le tableau de bord Cloudflare en un clic ; exportez en CSV.

**COFFRE-FORT D'IDENTIFIANTS**

- Gardez l'identifiant, le mot de passe et le secret 2FA de chaque compte Google, Cloudflare et Namecheap à côté de sa connexion, et obtenez le code 2FA du moment en un clic.
- Chiffré dans votre navigateur avec un mot de passe principal (AES-256-GCM, clé dérivée avec Argon2id). Se verrouille tout seul après le délai que vous choisissez et au redémarrage du navigateur.

**TÂCHES**

- Les tâches tournent en arrière-plan, survivent au redémarrage du navigateur, peuvent être mises en pause et reprises, et s'exportent en CSV.
- L'icône de la barre d'outils signale quand une tâche a besoin de vous.
- Plusieurs comptes Google, connexions Cloudflare et Namecheap côte à côte ; chaque tâche sait à qui elle appartient.
- Un fichier de sauvegarde chiffré transfère vos connexions Cloudflare et Namecheap, vos réglages et le coffre-fort vers un autre navigateur.

L'extension n'indexe rien elle-même et ne peut pas obliger Google à indexer une page : c'est Google qui décide. Elle vous décharge des clics répétitifs.

**ET ENSUITE**

Prévu, sans date : Bing Webmaster Tools et IndexNow, Yandex.Webmaster, suppression d'URL en masse, d'autres bureaux d'enregistrement, Bunny DNS. La feuille de route et un espace pour vos idées : [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**LANGUES DE L'INTERFACE**

Anglais et russe. D'autres langues sont prévues.

**CONFIDENTIALITÉ**

Aucune mesure d'audience, aucune télémétrie, rien n'est conservé sur un serveur. Les requêtes partent de votre navigateur vers Google, Cloudflare et Namecheap, sous vos propres comptes. Seule la connexion avec le client Google intégré passe par le serveur de connexion auth.webmaster.software, qui ne stocke rien. Politique de confidentialité : [webmaster.software/privacy](https://webmaster.software/privacy/)

Open source (MIT) : [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Guides : [webmaster.software/guides](https://webmaster.software/guides/)
