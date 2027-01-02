# Annotation API v1 — Source / Diff / Media

Viewers が文書を読み、行やページを描画する。Provider は注釈と操作を提供し、永続アンカー、権限、保存、送信を管理する。Viewers は Threads の型、RPC、DB を参照しない。Studio と Coding はタブの配置を決めるだけでよい。

## 読み取り専用の最小例

`uesyn.viewers` を `requires` に追加し、web facet で `ViewerExtensions` に登録する。`review-sdk/` は `pi-roam-studio` パッケージ内の共有ソースで、別バンドル間のモジュール変数や React Context の同一性には依存しない。

```tsx
import { collect, defineFacet } from "@earendil-works/pi-roam/v1";
import { useLayoutEffect } from "react";
import type { Binding } from "pi-roam-studio/annotations";
import { ViewerExtensions, type Resource } from "pi-roam-studio/contract.web";

function Note({ kind, publish }: Binding) {
  useLayoutEffect(() => {
    if (kind !== "source") return;
    publish({ marks: [{ id: "intro", target: { kind, from: 1, to: 1 },
      card: () => <small>Start here</small> }] });
  }, [kind, publish]);
  return null;
}
export default defineFacet((_host, self) => collect(self, ViewerExtensions, [{
  id: "example.note", accepts: (r: Resource) => r.kind === "file", annotations: Note,
}]));
```

- 型の正本は `../../review-sdk/annotations.ts` と `../../review-sdk/contract.web.ts`。`annotations` は `Binding` を受ける React コンポーネント。`toolbar` は一致する全拡張、置換 `renderer` は最初の一致だけを採用する。置換 renderer は標準 Annotation Host を経由しない。`accepts` が例外を投げた拡張はスキップする。`toolbar` の描画失敗は個別に表示し、置換 `renderer` の描画失敗時は標準ビューに戻す。
- Threads は Viewers なしでも動くので、未宣言の registry に `collect` せず、標準 `Components` の `ReviewAnnotations` トークン経由で同じ契約に参加する。この任意ブリッジは一実装だけ。通常の追加 Provider は registry を使う。
- Explorer 内の `Binding` と `RenderProps` には `browser` がある。ファイルへの移動には、同じマシンで `browser.folder` 配下の絶対パスを `browser.onOpen(path)` に渡す。セッション側のタブを開くと Explorer の背後に隠れる。
- `publish(layer)` は差分でなく全置換。`publish(undefined)` は取り下げ。表示順は登録順、次に `marks` の順。ID は Provider 内で一意にする。重複があるとそのバッチの印だけを棄却する。controller、カード、マーカー、ツールの描画例外は React の境界で分離する。通信やイベント処理の例外は Provider 自身で扱う。

## 寿命と座標

タブ、セッション、機械、パス、比較範囲、Reload が変わると controller を作り直す。解除時に `Binding.signal` を中止し、古い `publish` は無視する。同じ Binding 内で複数の非同期要求を並行する場合、最新の応答を選ぶのは Provider の責任。文書全体に対する印を公開し、ページ切替や差分の展開では Host が再配置する。Provider に文書本体や PDF.js ハンドルを渡さない。

| Target | Placement |
|---|---|
| `source {from,to}` | 1 始まり、両端込み。末尾行の直後 |
| `diff {side,from,to}` | `old` / `new` を区別した patch row。Split の表示行番号ではない |
| `media {hash,page,box}` | 画像は 1、PDF は 1 始まり。矩形は各軸 0〜10000。ページ上に `marker`、下に `card` |

`quote` を付けた行は引用全体を照合し、移動先が一意な場合だけ再配置する。Threads は旧側を Source の行とみなさない。非表示行をまたぐ選択は保存できない。配置できない既存カードは別枠に残す。Media はハッシュ不一致を `stale`、同じ版の別ページを `other-page` として区別する。`focus: { hash, page }` は新しいオブジェクトで移動を要求する。

## 編集と保存

`tool: { label, render(edit) }` がなければ読み取り専用。書き手が一つなら自動、複数なら利用者が選ぶ。新規編集はタブあたり一つで、所有者だけに `selection` を渡す。`lineLimit` は選択時の目安、`extend` は同じ側での Shift 拡張を許可する。保存可能なサイズは Provider でも検査する。

- `edit.verify(ctx)` は Source と Diff を再読込して表示時と照合する。Media は選択時のハッシュとページを使い、`extract` で必要なときだけ引用や切り抜きを得る。テキスト共有には同意を取る。
- 非同期処理後、保存直前に `lease.signal.throwIfAborted()` を呼ぶ。成功または取消時は `lease.finish()`。失敗時は本文を維持する。解除や書込ツールの取り下げで Lease は失効する。Lease は UI の所有権で、認可でも発行済み RPC の取消でもない。
- 返信など既存カードの入力は `pin()` が返す解除関数を cleanup で呼ぶ。複数フォームを許し、`blocked` の間はページ移動や Reload を抑止する。強制終了したタブの未保存テキストは永続化しない。

## 検証

`tests/annotations.mjs` は本番の配置、合成、Lease を検証する。`tests/workflow.mjs` の `providers` は配布対象外の `tests/probe.tsx` を独立した web プラグインとして一時配置し、Threads と同じ文書で動かす。
