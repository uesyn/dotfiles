# ちょっと質問

Pi Roam 1.12.0. Use the Main composer footer button or open the Btw tab (`local.btw.pane`) in Coding or Studio. Each thread takes a snapshot at first send. Only the standard read registration can execute, in the current working directory. No durable history. Hiding a retained pane keeps its threads; closing the tab discards them. Main must have run on this worker since the plugin loaded.

## 導入

Pi Roam 1.12.0 用のローカルプラグインです。このリポジトリでは Home Manager が共有プラグインとしてインストールします。詳細は `home-manager/pi-roam/README.md` を参照してください。開発時は `npm ci` 後に `npm run check` と `npm test` を実行します。

Main の入力欄の吹き出しアイコン「ちょっと質問」またはタブの追加メニューから開きます。Studio では Customize layout で配置を変更できます。フローティングパネルは Esc で隠し、吹き出しアイコンで再表示できます。タブ自体を閉じると履歴と下書きが消えます。通常のメッセージと混ぜず、横質問の入力欄で送信してください。PC は Enter で送信、Shift+Enter で改行します。タッチ端末では Enter で改行し、送信ボタンで送信します。「＋ 新しい質問」は最新の Main から作り直し、選択メニューで元の質問に戻れます。履歴と下書きは一時的です。ページの再読み込み、セッション切替、ワーカーの再起動で失われる場合があります。

## 実行範囲

- Main の送信権限がある人が、その人用の worker オブジェクトで利用します。各スレッドの最初の送信時に Main の確定済みモデル文脈を取得します。未完のツール呼び出しは除外します。以後はその文脈と横質問の履歴だけを使います。Main のキューや履歴には書き込みません。
- モデルは Main と同じプロバイダー・モデルです。worker 起動後にモデルがまだ呼ばれていなければ、先に Main で一度送信してください。モデルの利用料金が発生します。Main のツール定義も含めた prefix を保持しますが、キャッシュ共有は保証されません。表示値は回答の全ラウンドのキャッシュ読み取りトークン数を総入力トークン数で割った値です。
- 直接実行できるのは、標準 Coding tools で有効な `read` のみ。作業ディレクトリ配下か正規化後に確認します。ファイル内容もモデルへ送信されます。これは OS レベルの隔離ではありません。信頼できない作業環境には別途サンドボックスを利用してください。
- 質問ごとに最大 6 モデル呼び出し・10 ツール要求・180 秒。スレッドあたり 100 往復。自動要約やコンテキスト上限超過時の自動リトライはしません。

## テスト

Pi Roam のテストサーバーと faux モデルを使います。Chromium を含める場合は `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium npm test`。実モデルのキャッシュ率や課金はテスト対象外です。
