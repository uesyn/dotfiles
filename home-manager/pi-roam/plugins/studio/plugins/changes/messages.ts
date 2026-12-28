import { changes } from "./plugin.ts";

export const messages = changes.messages({
	en: {
		title: "Review changes",
		viewed: "Viewed",
		loading: "Loading…",
		refresh: "Refresh changes",
		noRepo: "No repository",
		detached: "Detached HEAD",
		noChanges: "No changes",
		allChanges: "All changes",
		working: "Working tree",
		extend: "Shift-click to extend the range.",
		older: "Older revisions omitted",
		binary: "Binary",
		more: "More files omitted",
	},
	ja: {
		title: "変更のレビュー",
		viewed: "確認済み",
		loading: "読み込み中…",
		refresh: "変更を再読み込み",
		noRepo: "リポジトリがありません",
		detached: "HEAD がブランチから切り離されています",
		noChanges: "変更なし",
		allChanges: "すべての変更",
		working: "作業ツリー",
		extend: "Shift キーを押しながらクリックすると範囲を広げられます。",
		older: "古いリビジョンは省略されています",
		binary: "バイナリ",
		more: "残りのファイルは省略されています",
	},
});

export const pluginTexts = [{
	locale: "ja",
	plugins: {
		[messages.namespace]: {
			title: "変更のレビュー",
			description: "リビジョンの範囲を選び、ファイルごとの差分を開けます。",
		},
	},
}];
