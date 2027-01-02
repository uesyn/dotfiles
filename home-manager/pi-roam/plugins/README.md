# Pi Roam プラグインの責務と依存

[Home Manager](../default.nix) が配布するのは単体の4パッケージと [Studio Suite](studio/README.md) の計5パッケージ。Suite は `chord.plugins` に登録した7プラグインを同梱する。`review-sdk` はライブラリで、独立したプラグインでも共有プロセスでもない。

## 有効化に必要な関係

ローカルのプラグイン間に限ると、`plugin.json` の `requires` は次の2行で尽きる。矢印の左が利用側。Pi 本体の依存は各マニフェストを参照。

```text
Studio → Explorer, Review (changes), Viewers, Threads, Btw, Worktree Session
Explorer, Review → Viewers
```

例えば Threads を無効にすると Studio にも影響するが、Review と Viewers はそれだけで利用できる。Studio が6本を必須とするのは配布上の仕様で、各機能が互いを必須とするわけではない。型の参照や任意の拡張の登録だけで `requires` を追加しない。変更時は [パッケージテスト](studio/tests/package.test.mjs) と、該当するプラグインだけを配置する [連携テスト](studio/plugins/viewers/tests/workflow.mjs) で確認する。

## 単体プラグイン

| プラグイン | 所有するもの | 分離を維持する境界 |
| --- | --- | --- |
| [Container Machine](container-machine/) | 既存コンテナの識別、実行コマンド、デーモンのキャッシュ | VM の起動やネットワーク設定は扱わない。 |
| [Gondolin Machine](gondolin-machine/) | VM のライフサイクル、ネットワークポリシー、ソケット経由の接続 | 設定フォームの入力変換とポリシー編集は分割候補。通信の許可判断を画面のプレビューに委ねない。 |
| [Location Picker](location-picker/) | Sessions の場所選択とフォルダー閲覧 | 入力補完は Sessions、マシン列挙は Environments に任せる。Explorer の作業ツリーとは選択対象が違う。 |
| [Notifications](notifications/) | 端末の登録、通知対象、配信 | `server.ts` から設定処理と配信処理を分ける際は、同時更新を直列化する範囲と送信時の権限確認を維持する。 |

両 Machine の `worker-connections.ts` は接続の再利用と破棄がほぼ共通。どちらもマシンとワークスペースで接続を区別し、再接続時にも対象と権限を照合する。一方、対象の同一性と接続開始方法は異なる。共通化するなら両方の単体配布に含められるライブラリにし、片方をもう一方の必須プラグインにはしない。

## Studio Suite

| プラグイン | 所有するもの | 他のプラグインとの接点 |
| --- | --- | --- |
| [Studio](studio/plugins/studio/) | セッションの移動、パネル配置、表示設定 | 機能の入口を配置する。Git 操作や確認済み状態は管理しない。 |
| [Worktree Session](studio/plugins/worktree-session/) | セッション作成・削除、チェックアウトの扱い | 画面とアクションを登録する。Studio は名前で参照し、Worktree Session 内のファイルは直接 import しない。 |
| [Explorer](studio/plugins/explorer/) | 作業フォルダーのツリーと専用タブ | 閲覧状態をページ内に保持し、実ファイルの表示は Viewers に渡す。 |
| [Review](studio/plugins/changes/) | 比較対象、確認順、個人の確認済み状態 | `surface.tsx` が一覧とタブ、`document.tsx` が1ファイルの読み込み・確認・取り消しを扱う。検証済み差分の描画は Viewers に渡す。 |
| [Viewers](studio/plugins/viewers/) | ファイル・差分・画像・PDF の表示、選択範囲 | `FileViewer` と `SnapshotViewer` を提供。注釈を表示するがコメントは保存しない。 |
| [Threads](studio/plugins/threads/) | セッションで共有するコメント、位置情報、エージェントへの送信 | 一覧の件数、注釈、レビュー内の議論を提供。`review:` 範囲の投稿だけは Review の `Latest.verify` で照合し、照合できなければ投稿しない。 |
| [Btw](studio/plugins/btw/) | 本会話から独立した個人の質問と履歴 | 読み取り専用の実行と復旧は worker 側。Studio は表示場所だけを扱う。Threads の共有履歴とは統合しない。 |

レビューのプラグイン間では [名前と型](studio/review-sdk/contract.web.ts) を共有する。各プラグインが別々にバンドルされるため、モジュール変数に他プラグインと共有する状態を置かない。詳細は [Review 設計](studio/docs/review.md) を参照。
