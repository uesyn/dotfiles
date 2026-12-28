import { explorer } from "./plugin.ts";

export const messages = explorer.messages({
	en: {
		title: "Explorer",
		loading: "Loading…",
	},
	ja: {
		title: "エクスプローラー",
		loading: "読み込み中…",
	},
});

export const pluginTexts = [{
	locale: "ja",
	plugins: {
		[messages.namespace]: {
			title: "エクスプローラー",
			description: "ファイルを開いたままセッションのフォルダーをツリーで参照できます。",
		},
	},
}];
