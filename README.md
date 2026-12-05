# tasks

tasks-gas のフロントエンド。Google Tasks をスマホ向け Web UI で読み書きする、ビルド不要の静的ページ（index.html 単体）。

- 本番: https://freddiefujiwara.com/tasks/
- ステージング: https://freddiefujiwara.com/tasks/staging/
- 認証は Google ログイン（/gmail と同方式）。tasks-gas の auth で発行された30日セッションを、この端末の localStorage にだけ保存する（本番／ステージングでキーは別）
- 共有リンク（マジックリンク）も /gmail と同方式。サインイン中の画面から「共有リンク」でリンク（#share=<トークン>、有効期限1か月）を発行でき、開いた側はログインなしで validate_share により通常セッションへ交換して入る。再発行すると前のリンクは失効する。共有セッションは発行者本人と同じ権限（読み書き可）
- タスク行をタップすると詳細画面が開き、タイトル・メモ・期限を編集できる（戻ると自動保存。期限はクリアも可能）
- リスト切替はパス形式の URL（/tasks/l/<listId>）で表す。404.html が深リンクをアプリに戻す
- 新しい版の配信は /asset と同じ仕組み（ビルドIDをページに埋め込み、再取得して差分があれば更新バナーを出す）
- 色は /asset のパレット（既定はダーク、端末の設定としてライトに切替可）

## 開発

```sh
node --test test/tasks.test.cjs   # 単体テスト（DOMスタブ）
```

デプロイは GitHub Pages（pages.yml）。main への push でテスト後に公開される。
