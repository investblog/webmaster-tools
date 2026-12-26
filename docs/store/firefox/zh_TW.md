已經提交 Sitemap，Search Console 卻仍將網頁列為「Crawled – currently not indexed」或「Discovered – currently not indexed」？Webmaster Tools 會替這些網頁要求建立索引並驗證修正，你可以同時去忙別的事。它還能大量新增及驗證網站、提交 Sitemap、將網域移轉到 Cloudflare，並在 Namecheap 切換名稱伺服器。

網站管理員主控台中原本要點上好幾個小時的大量作業，一個側邊欄就能完成。目前支援 Google Search Console；Bing Webmaster Tools 和 Yandex.Webmaster 已在規劃中。

**Google Search Console**

- 為 Google 略過的網頁要求建立索引。在「Page indexing」報表中開啟原因頁面，然後按下「URLs from the reason page」。擴充功能會在你開啟的 Search Console 分頁中，為每個網址按下「Request indexing」，維持接近真人的速度，達到 Google 每日配額時暫停，最後按下「Validate fix」。也可以使用貼上的清單、檔案、Sitemap 或 Search Console 匯出檔。
- 要求前先檢查清單。原因表格裡是 Google 記得的內容，而不是網站現在提供的內容：常見的有重新導向、404、帶有 noindex 或 canonical 指向他處的網頁，以及已無法解析的主機。「Check URLs」會從你的瀏覽器逐一檢查這些網頁，標出 Google 會拒絕的網址；「Remove from the list」可將它們移出工作，讓每日配額用在能建立索引的網頁上。
- 大量提交 Sitemap。依同一個網址範本為每個網站提交 Sitemap，並顯示 Search Console 回報的結果。
- 大量新增及驗證網站。貼上網域清單：擴充功能會將它們新增為 Search Console 資源，並透過 DNS TXT 記錄驗證擁有權。使用 Cloudflare 時會自行建立記錄，並等到 Google 偵測到為止；使用其他 DNS 代管服務時，會顯示需要手動新增的記錄。

**Cloudflare 與 Namecheap**

- Cloudflare 區域與記錄。可選擇將網域連同網站的記錄一起新增到 Cloudflare。
- Namecheap 名稱伺服器。提供 Namecheap API 金鑰後，同一項工作會將網域的名稱伺服器切換到 Cloudflare。切換前會先把每個網域的 DNS 記錄從 Namecheap 複製到新區域，讓網站和郵件繼續正常運作。若某個網域的記錄無法全部複製（URL 重新導向、Namecheap 郵件轉寄），則維持原狀，並在工作記錄中說明原因。
- 尋找。一張表列出你的 Cloudflare 與 Namecheap 連線能看到的所有網域：所屬帳戶、狀態和名稱伺服器。可輸入文字篩選或貼上網域清單；一鍵在 Cloudflare 控制台開啟區域；匯出為 CSV。

**登入資訊保管庫**

- 將每個 Google、Cloudflare 和 Namecheap 帳戶的登入名稱、密碼和 2FA 金鑰存放在對應連線旁，一鍵取得目前的 2FA 驗證碼。
- 在瀏覽器中以主密碼加密（AES-256-GCM，金鑰由 Argon2id 衍生）。到達你設定的時間後，以及瀏覽器重新啟動時，會自動鎖定。

**工作**

- 工作在背景執行，瀏覽器重新啟動後仍會繼續，可以暫停與繼續，並可匯出為 CSV。
- 工作需要你處理時，工具列圖示會提示。
- 可同時使用多個 Google 帳戶以及 Cloudflare 和 Namecheap 連線；每項工作都會記得自己屬於哪個帳戶。
- 透過加密備份檔，可將 Cloudflare 和 Namecheap 連線、設定及保管庫移到另一個瀏覽器。

擴充功能本身不會為任何內容建立索引，也無法讓 Google 為網頁建立索引：這由 Google 決定。它只是替你完成繁瑣的點擊作業。

**未來規劃**

已在規劃中，尚無時程：Bing Webmaster Tools 和 IndexNow、Yandex.Webmaster、大量移除網址、更多網域註冊商、Bunny DNS。開發藍圖與意見回饋：[webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**介面語言**

英文和俄文。更多語言正在規劃中。

**隱私權**

沒有分析、沒有遙測，伺服器上不保存任何資料。要求會以你自己的帳戶從你的瀏覽器傳送到 Google、Cloudflare 和 Namecheap。只有使用內建 Google 用戶端登入時，才會經過登入伺服器 auth.webmaster.software，該伺服器不儲存任何內容。隱私權政策：[webmaster.software/privacy](https://webmaster.software/privacy/)

開放原始碼（MIT）：[github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

使用指南：[webmaster.software/guides](https://webmaster.software/guides/)
