import { explorer } from "./plugin.ts";

export const messages = explorer.messages({
	en: {
		title: "Explorer",
		loading: "Loading…",
		maximize: "Maximize",
		restore: "Restore size",
		closeMode: "Close Explorer",
		finishEdit: "Send or cancel your comment before closing Explorer.",
		back: "Back to the file tree",
		opened: "Open files",
		closeTab: (path: string) => `Close ${path}`,
		selectFile: "Select a file to open it here.",
		resize: "Resize file tree",
	},
	ja: {
		title: "エクスプローラー",
		loading: "読み込み中…",
		maximize: "最大化",
		restore: "元の大きさに戻す",
		closeMode: "エクスプローラーを閉じる",
		finishEdit: "エクスプローラーを閉じる前に、コメントを送信またはキャンセルしてください。",
		back: "ファイルツリーに戻る",
		opened: "開いているファイル",
		closeTab: (path: string) => `${path} を閉じる`,
		selectFile: "ファイルを選択するとここに表示されます。",
		resize: "ファイルツリーの幅を変更",
	},
});

export const pluginTexts = [{
	locale: "ja",
	plugins: {
		[messages.namespace]: {
			title: "エクスプローラー",
			description: "セッションのファイルをタブで開き、閉じた後も続きから閲覧できます。",
		},
	},
}];
