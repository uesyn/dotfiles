# Code Threads

Review source files and Git changes with the session's main agent. Select lines, save private drafts, send a bounded selection together, and receive replies inline.

## セットアップ

Pi Roam 1.11.0 用のローカルプラグインです。このリポジトリでは Home Manager が共有プラグインとしてインストールします。切り替え時の注意は `home-manager/pi-roam/README.md` を参照してください。

`pi.vcs` は必須です。Git 差分には `pi.git` と作業マシンの Git も必要です。Code Threads は `pi.vcs` が提供する `VcsBackends` レジストリ経由で標準の Git 実装を利用します。`pi.vcs` は有効のままにしてください。`pi.git` がなくても、通常ファイルのコメントや保存済みの下書き一覧は利用できます。

「Threads · Changes」が Code Threads の画面です。標準の「Changes」とはコメントの保存先が別です。内蔵 Git 版からの更新にデータ移行は不要です。

## 操作

1. Coding のセッションで Files から対象ファイルを開き、必要なら Show as → Threads。対応拡張子は `web.tsx` を参照。通常の Source にも切り替え可能。Git リポジトリ外でも利用できます。
2. 行番号をクリックまたはドラッグ。Shift＋クリックで範囲を広げます。ドラッグ中は行範囲・行数が表示され、上下端で自動スクロールします。Esc でキャンセル。Split では開始側に固定されます。50行を超えると表示が赤くなり、保存できません。質問や依頼をそのまま書きます。質問・調査には回答のみ、明示的な依頼か提案への明確な承認があれば修正、曖昧なら先に確認するようモデルに指示します。権限分離ではありません。
3. Add to review または Ctrl/Cmd+Enter で保存。Esc でキャンセル。Send はその1件だけ送信します。下書きは送信するまで本人専用です。送信後は同じセッションの参加者が引用を含めて閲覧できます。
4. 吹き出しアイコン（Threads / N drafts） からファイル別・個別に選択し、必要なら全体への指示を付けて Send N comments。未選択分は下書きのままです。All threads で一覧を確認できます。
5. 返信は行の下に表示されます。同じスレッドに追加質問も送信できます。Resolve / Reopen に対応。メインチャットでは依頼が折りたたまれます。通常のツール利用履歴やエージェントの最終回答は残ります。
6. ＋ → Threads · Changes で Git の未コミット変更・ブランチ・コミット範囲、Unified / Split、All lines、Viewed、旧側と新側へのコメントを利用できます。差分の表示上限は200リビジョン、3,000ファイル、1ファイルのパッチ1 MiBです。

## 送信とコンテキスト

- 選択した最大16件を1入力として送ります。入力は場所・ID・本文・全体指示・JSON エスケープ込みで12,000 UTF-16コード単位まで。トークン数ではありません。本文を勝手に切らず、超過時は送信を拒否します。
- 新規の引用は最大480文字、収まらなければ省略します。返信は親IDと新しい依頼だけで、引用や会話履歴を送り直しません。ファイル全文や差分全文を自動でモデルに渡しません。
- エージェント用 `local__code_threads__tools` の `comments({})` は未解決のスレッド概要を新しい順に8件、`comments({thread})` は指定スレッドのメッセージを4件ずつ返します。`offset` で次ページ、`bodyOffset` で長文の続きを取得。下書きは返りません。`reply({comment, body})` でインライン返信、`resolve` で解決、`comment` で Git リポジトリのファイルに投稿できます。
- メインエージェントを共有するため、既存の履歴、モデル自身が読み込むファイルやツール結果、返信生成分のトークンは別です。インライン返信には Code Threads tools の reply が有効で、モデルが実際に呼び出す必要があります。

## 制限と開発

- FileViewer API はマシンIDを渡さないため、セッションの作業マシン上のファイルを対象とします。保存時に同じパスの内容を照合します。複数マシンの同一パス運用は非対応。ファイル変更後は再度開いてください。位置が不明なコメントは Outdated として表示します。Code Threads を提供するセッション領域の外では読み取り専用です。
- 本機でのテストは `npm test`、型検査は `npm run typecheck`。別環境では先に開発依存をインストールしてください。`pi-roam plugin check .` のハイフンからアンダースコアへの変換警告はツール名の表記についてです。
- `npm test` には Git が必要です。`tests/vcs-integration.test.mjs` は使い捨てのテストサーバーとリポジトリで標準バックエンド・差分・下書き保存・Git なしでの再起動を検証します。稼働中の Pi は使いません。
- リポジトリの取得結果には `@earendil-works/pi-roam/v1/vcs` のスキーマを使います。永続化される `Anchor` のパスとリビジョンの制約は v1 のまま保ち、変更時は移行を検討してください。
- ローカル利用向け。Pi Roam 1.11.0 同梱の `plugins/vcs`（Earendil）から派生しています。元の VCS 説明は `UPSTREAM.md`。`source.tsx` はファイル連携、`batch.tsx` は一括送信、`budget.ts` は入力予算、`store.ts` は永続化、`vcs-object.ts` は権限と RPC、`send.ts` は Main への配送、`tools.ts` はエージェント連携です。Git バックエンドの更新は標準プラグインに追従します。独自のレビュー UI・権限処理などには上流の更新が自動反映されません。
