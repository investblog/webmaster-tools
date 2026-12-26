已经提交了站点地图，Search Console 却仍将网页列为“已抓取 - 尚未编入索引”或“已发现 - 尚未编入索引”？Webmaster Tools 会为这些网页请求编入索引并验证修复，您可以同时去做别的事。它还能批量添加和验证网站、提交站点地图、将域名迁移到 Cloudflare，并在 Namecheap 切换域名服务器。

网站站长控制台中原本要点击好几个小时的批量操作，一个侧栏就能完成。目前支持 Google Search Console；Bing Webmaster Tools 和 Yandex.Webmaster 已在计划中。

**Google Search Console**

- 为 Google 跳过的网页请求编入索引。在“网页索引编制”报告中打开原因页面，点击“URLs from the reason page”。扩展程序会在您打开的 Search Console 标签页中为每个网址点击“请求编入索引”，保持接近真人的节奏，达到 Google 每日配额时暂停，最后点击“验证修复”。也可以使用粘贴的列表、文件、站点地图或 Search Console 导出文件。
- 请求前先检查列表。原因表格里是 Google 记住的内容，而不是网站现在提供的内容：常见的有重定向、404、带 noindex 或 canonical 指向别处的网页，以及已无法解析的主机。“Check URLs”会从您的浏览器逐个访问这些网页，标出 Google 会拒绝的网址；“Remove from the list”可将它们移出任务，让每日配额用在能被编入索引的网页上。
- 批量提交站点地图。按同一个地址模板为每个网站提交站点地图，并显示 Search Console 返回的结果。
- 批量添加和验证网站。粘贴域名列表：扩展程序会将它们添加为 Search Console 资源，并通过 DNS TXT 记录验证所有权。使用 Cloudflare 时，它会自行创建记录并等待 Google 识别到；使用其他 DNS 托管商时，它会显示需要手动添加的记录。

**Cloudflare 与 Namecheap**

- Cloudflare 区域和记录。可选择将域名连同网站的记录一起添加到 Cloudflare。
- Namecheap 域名服务器。提供 Namecheap API 密钥后，同一任务会将域名的域名服务器切换到 Cloudflare。切换前，它会先把每个域名的 DNS 记录从 Namecheap 复制到新区域，让网站和邮件继续正常运行。如果某个域名的记录无法全部复制（URL 重定向、Namecheap 邮件转发），则保持原样，并在任务日志中说明原因。
- 查找。一张表列出您的 Cloudflare 和 Namecheap 连接能看到的所有域名：所在账号、状态和域名服务器。可输入文字筛选或粘贴域名列表；一键在 Cloudflare 控制面板中打开区域；导出为 CSV。

**登录信息保管库**

- 将每个 Google、Cloudflare 和 Namecheap 账号的登录名、密码和 2FA 密钥保存在对应连接旁边，一键获取当前的 2FA 验证码。
- 在浏览器中用主密码加密（AES-256-GCM，密钥由 Argon2id 派生）。到达您设定的时间后以及浏览器重启时自动锁定。

**任务**

- 任务在后台运行，浏览器重启后仍会继续，可以暂停和恢复，并可导出为 CSV。
- 当任务需要您处理时，工具栏图标会提示。
- 可同时使用多个 Google 账号以及 Cloudflare 和 Namecheap 连接；每个任务都会记住它属于哪个账号。
- 通过加密备份文件，可将 Cloudflare 和 Namecheap 连接、设置及保管库迁移到另一个浏览器。

扩展程序本身不会为任何内容编入索引，也无法让 Google 将网页编入索引：这由 Google 决定。它只是替您完成繁琐的点击操作。

**后续计划**

已在计划中，暂无时间表：Bing Webmaster Tools 和 IndexNow、Yandex.Webmaster、批量移除网址、更多域名注册商、Bunny DNS。路线图及想法征集：[webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**界面语言**

英语和俄语。更多语言正在计划中。

**隐私**

无分析、无遥测，服务器上不保存任何数据。请求以您自己的账号从您的浏览器发送到 Google、Cloudflare 和 Namecheap。只有使用内置 Google 客户端登录时才会经过登录服务器 auth.webmaster.software，该服务器不存储任何内容。隐私政策：[webmaster.software/privacy](https://webmaster.software/privacy/)

开源（MIT）：[github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

使用指南：[webmaster.software/guides](https://webmaster.software/guides/)
