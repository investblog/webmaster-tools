サイトマップを送信したのに、Search Console でページが「クロール済み - インデックス未登録」や「検出 - インデックス未登録」のままになっていませんか？Webmaster Tools は、あなたが別の作業をしている間に、それらのページのインデックス登録をリクエストし、修正の検証まで行います。さらに、サイトの一括追加と所有権の確認、サイトマップの送信、ドメインの Cloudflare への移行、Namecheap でのネームサーバーの切り替えにも対応しています。

ウェブマスター向けコンソールで何時間ものクリックが必要な一括作業を、1 つのサイドバーで。現在は Google Search Console に対応しており、Bing Webmaster Tools と Yandex.Webmaster は対応予定です。

**Google Search Console**

- Google がスキップしたページのインデックス登録をリクエスト。「ページのインデックス登録」レポートで理由のページを開き、「URLs from the reason page」を押します。拡張機能は、開いている Search Console のタブで URL ごとに「インデックス登録をリクエスト」をクリックし、人間らしいペースを保ち、Google の 1 日の割り当て上限で一時停止し、最後に「修正を検証」を押します。貼り付けたリスト、ファイル、サイトマップ、Search Console のエクスポートも使えます。
- リクエスト前にリストを確認。理由の表にあるのは Google が覚えているもので、サイトが今返しているものではありません。リダイレクト、404、noindex のページや canonical が別の URL を指すページ、もう名前解決できないホストがよく混ざっています。「Check URLs」はブラウザから各ページに問い合わせ、Google が拒否するものに印を付けます。「Remove from the list」でそれらをジョブから外せば、1 日の割り当てをインデックス登録できるページに使えます。
- サイトマップの一括送信。1 つのアドレス テンプレートからすべてのサイトにサイトマップを送信し、Search Console からの応答を表示します。
- サイトの一括追加と確認。ドメインのリストを貼り付けると、拡張機能が Search Console のプロパティとして追加し、DNS の TXT レコードで所有権を確認します。Cloudflare ならレコードを自動で作成し、Google が認識するまで待ちます。その他の DNS ホストでは、手動で追加するレコードを表示します。

**Cloudflare と Namecheap**

- Cloudflare のゾーンとレコード。必要に応じて、ドメインをサイトのレコードごと Cloudflare に追加します。
- Namecheap のネームサーバー。Namecheap の API キーがあれば、同じジョブでドメインのネームサーバーを Cloudflare に切り替えます。その前に各ドメインの DNS レコードを Namecheap から新しいゾーンにコピーするので、サイトとメールは引き続き動作します。すべてのレコードをコピーできないドメイン（URL リダイレクト、Namecheap のメール転送）はそのままにし、理由をジョブのログに記録します。
- 検索。Cloudflare と Namecheap の接続から見えるすべてのドメインを 1 つの表に表示し、どのアカウントにあるか、状態、ネームサーバーがわかります。入力して絞り込むか、ドメインのリストを貼り付けます。Cloudflare ダッシュボードのゾーンをワンクリックで開き、CSV にエクスポートできます。

**ログイン保管庫**

- Google、Cloudflare、Namecheap の各アカウントのログイン、パスワード、2FA シークレットをその接続の横に保管し、現在の 2FA コードをワンクリックで取得できます。
- マスター パスワードによりブラウザ内で暗号化（AES-256-GCM、鍵は Argon2id で導出）。指定した時間が経過したときと、ブラウザの再起動時に自動でロックされます。

**ジョブ**

- ジョブはバックグラウンドで実行され、ブラウザを再起動しても続き、一時停止と再開、CSV へのエクスポートができます。
- 対応が必要なジョブがあると、ツールバーのアイコンでお知らせします。
- 複数の Google アカウント、Cloudflare と Namecheap の接続を並行して使え、各ジョブはどのアカウントのものかを覚えています。
- 暗号化されたバックアップ ファイルで、Cloudflare と Namecheap の接続、設定、保管庫を別のブラウザに移せます。

拡張機能自体は何もインデックスせず、Google にページをインデックスさせることもできません。決めるのは Google です。面倒なクリック作業を代わりに引き受けます。

**今後の予定**

時期は未定ですが、Bing Webmaster Tools と IndexNow、Yandex.Webmaster、URL の一括削除、他のレジストラー、Bunny DNS に対応予定です。ロードマップとアイデアの投稿先: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**インターフェースの言語**

英語とロシア語。他の言語にも対応予定です。

**プライバシー**

アナリティクスもテレメトリーもなく、サーバーには何も保存しません。リクエストはお使いのブラウザから、ご自身のアカウントで Google、Cloudflare、Namecheap に送られます。組み込みの Google クライアントによるログインのみ、ログイン サーバー auth.webmaster.software を経由しますが、このサーバーは何も保存しません。プライバシー ポリシー: [webmaster.software/privacy](https://webmaster.software/privacy/)

オープンソース（MIT）: [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

ガイド: [webmaster.software/guides](https://webmaster.software/guides/)
