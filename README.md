# tasks

tasks-gas のフロントエンド。Google Tasks をスマホ向け Web UI で読み書きする、ビルド不要の静的ページ（index.html 単体）。

- 本番: https://freddiefujiwara.com/tasks/
- ステージング: https://freddiefujiwara.com/tasks/staging/
- 認証は Google ログイン（/gmail と同方式）。tasks-gas の auth で発行された30日セッションを、この端末の localStorage にだけ保存する（本番／ステージングでキーは別）
- 共有リンク（マジックリンク）も /gmail と同方式。サインイン中の画面から「共有リンク」でリンク（#share=<トークン>、有効期限1か月）を発行でき、開いた側はログインなしで validate_share により通常セッションへ交換して入る。再発行すると前のリンクは失効する。共有セッションは発行者本人と同じ権限（読み書き可）
- タスク行をタップすると詳細画面が開き、タイトル・メモ・期限を編集できる（戻ると自動保存。期限はクリアも可能）
- リストは `/tasks/My%20Tasks`、詳細は `/tasks/My%20Tasks/<task-id>`、新規は `/tasks/My%20Tasks/-/new` から直接開ける。
- リスト切替メニューの「新しいリストを作成」から名前を入力し、完了するとそのリストが開く。作成画面は `/tasks/My%20Tasks/-/new-list` から直接開ける。
- リスト下部の「完了」を開いて、完了済みタスクのチェックを外すと未完了に戻る。開いた状態は `/tasks/My%20Tasks/-/completed` から再表示できる。
- 共有リンクの発行画面は `/tasks/My%20Tasks/-/share`。詳細からも発行でき、認証後は元のリストやタスクが開く。トークンは URL のフラグメントにだけ置き、読み取り後にアドレスから除く。共有権限はそのリストやタスクに限定されない。
- 同名・予約名のリストはリスト ID で区別する。従来の `/tasks/l/<listId>` と `/tasks/#share=…` も利用できる。GitHub Pages の `404.html` が深いパスを本番・ステージングそれぞれの入口に戻す。
- 既定リストの正確な名前と、一覧にない完了済みタスクなどの詳細には、tasks-gas の `listId` 応答および認証済み `get` API が必要。
- 新しい版の配信は /asset と同じ仕組み（ビルドIDをページに埋め込み、再取得して差分があれば更新バナーを出す）
- 色は /asset のパレット（既定はダーク、端末の設定としてライトに切替可）

## 開発

```sh
node --test test/tasks.test.cjs   # 単体テスト（DOMスタブ）
```

デプロイは GitHub Pages（pages.yml）。main への push でテスト後に公開される。
