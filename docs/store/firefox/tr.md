Site haritasını gönderdiniz ama Search Console sayfaları hâlâ “Tarandı: Şu anda dizine eklenmiş değil” veya “Bulundu: Şu anda dizine eklenmiş değil” olarak mı gösteriyor? Webmaster Tools, siz başka işlerle uğraşırken bu sayfalar için dizine ekleme isteğinde bulunur ve düzeltmeyi doğrular. Ayrıca siteleri toplu olarak ekler ve doğrular, site haritalarını gönderir, alan adlarını Cloudflare'a taşır ve Namecheap'teki ad sunucularını değiştirir.

Webmaster konsollarında normalde saatlerce tıklama gerektiren toplu işler için tek bir kenar çubuğu. Şu anda Google Search Console'da çalışıyor; Bing Webmaster Tools ve Yandex.Webmaster planlanıyor.

**GOOGLE SEARCH CONSOLE**

- Google'ın atladığı sayfalar için dizine ekleme isteği. “Sayfa dizine ekleme” raporunda neden sayfasını açın ve “URLs from the reason page” düğmesine basın. Uzantı, açık Search Console sekmenizdeki her URL için “Dizine eklenmesini iste” düğmesine tıklar, insan temposunu korur, Google'ın günlük kotasına ulaşınca duraklar ve sonunda “Düzeltmeyi doğrula” düğmesine basar. Yapıştırılmış bir liste, bir dosya, bir site haritası veya Search Console dışa aktarımı da kullanılabilir.
- İstekten önce listeyi kontrol edin. Neden tablosu, sitenin bugün sunduğunu değil, Google'ın hatırladığını tutar: çoğu zaman bir yönlendirme, bir 404, noindex taşıyan ya da kanonik adresi başka yeri gösteren bir sayfa, artık çözümlenmeyen bir ana makine. “Check URLs” her sayfayı tarayıcınızdan sorgular ve Google'ın reddedeceklerini işaretler; “Remove from the list” onları işin listesinden çıkarır, böylece günlük kota dizine eklenebilecek sayfalara gider.
- Toplu site haritası gönderimi. Tek bir adres şablonuyla her site için site haritası gönderir ve Search Console'un verdiği yanıtı gösterir.
- Siteleri toplu ekleme ve doğrulama. Alan adı listesini yapıştırın: uzantı bunları Search Console mülkü olarak ekler ve sahipliği bir DNS TXT kaydıyla doğrular. Cloudflare kullanıyorsanız kaydı kendisi oluşturur ve Google kaydı görene kadar bekler; başka bir DNS sağlayıcısında elle eklemeniz gereken kaydı gösterir.

**CLOUDFLARE VE NAMECHEAP**

- Cloudflare bölgeleri ve kayıtları. İsteğe bağlı olarak alan adlarını sitenin kayıtlarıyla birlikte Cloudflare'a ekler.
- Namecheap'te ad sunucuları. Namecheap API anahtarıyla aynı iş, alan adlarının ad sunucularını Cloudflare'a geçirir. Önce her alan adının DNS kayıtlarını Namecheap'ten yeni bölgeye kopyalar; böylece site ve e-posta çalışmaya devam eder. Kayıtlarının tümü kopyalanamayan bir alan adı (URL yönlendirmeleri, Namecheap e-posta yönlendirmesi) olduğu gibi bırakılır ve iş günlüğü nedenini belirtir.
- Bul. Cloudflare ve Namecheap bağlantılarınızın gördüğü tüm alan adları tek bir tabloda: hangi hesapta olduğu, durumu ve ad sunucuları. Filtrelemek için yazın veya bir alan adı listesi yapıştırın; bir bölgeyi tek tıkla Cloudflare panelinde açın; CSV'ye aktarın.

**GİRİŞ BİLGİLERİ KASASI**

- Her Google, Cloudflare ve Namecheap hesabının kullanıcı adını, parolasını ve 2FA gizli anahtarını bağlantısının yanında saklayın; güncel 2FA kodunu tek tıkla alın.
- Tarayıcınızda bir ana parolayla şifrelenir (AES-256-GCM, anahtar Argon2id ile türetilir). Seçtiğiniz süre dolunca ve tarayıcı yeniden başlatıldığında kendiliğinden kilitlenir.

**İŞLER**

- İşler arka planda çalışır, tarayıcı yeniden başlatılsa da devam eder, duraklatılıp sürdürülebilir ve CSV'ye aktarılabilir.
- Araç çubuğundaki simge, bir iş sizi beklediğinde bunu gösterir.
- Birden fazla Google hesabı, Cloudflare ve Namecheap bağlantısı yan yana; her iş kime ait olduğunu hatırlar.
- Şifrelenmiş bir yedek dosyası, Cloudflare ve Namecheap bağlantılarınızı, ayarlarınızı ve kasayı başka bir tarayıcıya taşır.

Uzantı kendisi hiçbir şeyi dizine eklemez ve Google'ı bir sayfayı dizine eklemeye zorlayamaz: kararı Google verir. Rutin tıklama işini sizin yerinize yapar.

**SIRADA NE VAR**

Tarihsiz planlananlar: Bing Webmaster Tools ve IndexNow, Yandex.Webmaster, toplu URL kaldırma, daha fazla alan adı kayıt şirketi, Bunny DNS. Yol haritası ve fikirleriniz için bir yer: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**ARAYÜZ DİLLERİ**

İngilizce ve Rusça. Başka diller de planlanıyor.

**GİZLİLİK**

Analitik yok, telemetri yok, sunucuda hiçbir şey saklanmaz. İstekler tarayıcınızdan kendi hesaplarınızla Google, Cloudflare ve Namecheap'e gider. Yalnızca yerleşik Google istemcisiyle yapılan giriş, hiçbir şey saklamayan auth.webmaster.software giriş sunucusundan geçer. Gizlilik politikası: [webmaster.software/privacy](https://webmaster.software/privacy/)

Açık kaynak (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Kılavuzlar: [webmaster.software/guides](https://webmaster.software/guides/)
