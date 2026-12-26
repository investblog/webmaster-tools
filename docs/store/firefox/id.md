Sudah mengirim sitemap, tetapi Search Console masih menampilkan halaman sebagai “Crawled – currently not indexed” atau “Discovered – currently not indexed”? Webmaster Tools meminta pengindeksan untuk halaman tersebut dan memvalidasi perbaikannya sementara Anda mengerjakan hal lain. Selain itu, ekstensi ini menambahkan dan memverifikasi situs secara massal, mengirim sitemap, memindahkan domain ke Cloudflare, dan mengganti nameserver-nya di Namecheap.

Satu bilah samping untuk pekerjaan massal di konsol webmaster yang jika dikerjakan manual memakan waktu berjam-jam mengklik. Saat ini ekstensi berfungsi di Google Search Console; Bing Webmaster Tools dan Yandex.Webmaster sedang direncanakan.

**GOOGLE SEARCH CONSOLE**

- Minta pengindeksan untuk halaman yang dilewati Google. Buka halaman alasan di laporan “Page indexing”, lalu tekan “URLs from the reason page”. Ekstensi mengklik “Request indexing” untuk setiap URL di tab Search Console yang sedang terbuka, dengan tempo seperti manusia, berhenti sejenak saat mencapai kuota harian Google, dan menekan “Validate fix” di akhir. Daftar yang ditempel, file, sitemap, atau ekspor Search Console juga bisa dipakai.
- Periksa daftar sebelum meminta. Tabel alasan berisi apa yang diingat Google, bukan apa yang disajikan situs sekarang: sering kali pengalihan, 404, halaman dengan noindex atau canonical ke alamat lain, host yang sudah tidak bisa di-resolve. “Check URLs” memeriksa setiap halaman dari browser Anda dan menandai yang akan ditolak Google; “Remove from the list” mengeluarkannya dari tugas, sehingga kuota harian dipakai untuk halaman yang bisa diindeks.
- Sitemap secara massal. Mengirim sitemap untuk setiap situs dari satu templat alamat dan menampilkan respons Search Console.
- Tambah dan verifikasi situs secara massal. Tempel daftar domain: ekstensi menambahkannya sebagai properti Search Console dan memverifikasi kepemilikan dengan record TXT DNS. Dengan Cloudflare, ekstensi membuat record itu sendiri dan menunggu sampai Google melihatnya; dengan penyedia DNS lain, ekstensi menampilkan record yang perlu ditambahkan secara manual.

**CLOUDFLARE DAN NAMECHEAP**

- Zona dan record Cloudflare. Opsional: menambahkan domain ke Cloudflare beserta record situsnya.
- Nameserver di Namecheap. Dengan kunci API Namecheap, tugas yang sama mengganti nameserver domain ke Cloudflare. Sebelumnya, ekstensi menyalin record DNS setiap domain dari Namecheap ke zona baru agar situs dan email tetap berjalan. Domain yang record-nya tidak bisa disalin semua (pengalihan URL, penerusan email Namecheap) dibiarkan apa adanya, dan log tugas mencatat alasannya.
- Cari. Satu tabel berisi semua domain yang terlihat oleh koneksi Cloudflare dan Namecheap Anda: akun pemiliknya, statusnya, dan nameserver-nya. Ketik untuk memfilter atau tempel daftar domain; buka zona di dasbor Cloudflare dengan satu klik; ekspor ke CSV.

**BRANKAS LOGIN**

- Simpan login, kata sandi, dan kunci rahasia 2FA setiap akun Google, Cloudflare, dan Namecheap di samping koneksinya, lalu dapatkan kode 2FA saat ini dengan satu klik.
- Dienkripsi di browser Anda dengan kata sandi utama (AES-256-GCM, kunci diturunkan dengan Argon2id). Terkunci otomatis setelah waktu yang Anda pilih dan saat browser dimulai ulang.

**TUGAS**

- Tugas berjalan di latar belakang, tetap berlanjut setelah browser dimulai ulang, dapat dijeda dan dilanjutkan, serta dapat diekspor ke CSV.
- Ikon di toolbar menunjukkan kapan sebuah tugas membutuhkan Anda.
- Beberapa akun Google serta koneksi Cloudflare dan Namecheap berdampingan; setiap tugas ingat milik siapa.
- File cadangan terenkripsi memindahkan koneksi Cloudflare dan Namecheap, pengaturan, serta brankas ke browser lain.

Ekstensi ini tidak mengindeks apa pun sendiri dan tidak bisa membuat Google mengindeks sebuah halaman: Google yang memutuskan. Ekstensi ini mengambil alih klik rutin dari tangan Anda.

**BERIKUTNYA**

Direncanakan, tanpa tanggal: Bing Webmaster Tools dan IndexNow, Yandex.Webmaster, penghapusan URL massal, lebih banyak registrar, Bunny DNS. Peta jalan dan tempat untuk ide Anda: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**BAHASA ANTARMUKA**

Inggris dan Rusia. Bahasa lain sedang direncanakan.

**PRIVASI**

Tanpa analitik, tanpa telemetri, tidak ada yang disimpan di server. Permintaan dikirim dari browser Anda ke Google, Cloudflare, dan Namecheap dengan akun Anda sendiri. Hanya login dengan klien Google bawaan yang melewati server login auth.webmaster.software, yang tidak menyimpan apa pun. Kebijakan privasi: [webmaster.software/privacy](https://webmaster.software/privacy/)

Sumber terbuka (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Panduan: [webmaster.software/guides](https://webmaster.software/guides/)
