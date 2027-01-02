import { type MessageData, PluginError } from "@earendil-works/pi-roam/v1";
import { containerPlugin } from "./plugin.ts";

export const messages = containerPlugin.messages({
	en: {
		kindTitle: "Container machine",
		tickEdit: "Edit settings",
		selectAndTest: "Select a running container and test the connection.",
		ownerOnly: "Only a Pi owner can manage containers.",
		loading: "Loading containers…",
		runtime: "Runtime",
		runningContainer: "Running container",
		noContainers: "No running containers",
		selectContainer: "Select container…",
		refresh: "Refresh",
		unavailable: (id: string) =>
			`Saved container ${id} is unavailable or replaced. Select the new target explicitly.`,
		user: "User (optional)",
		defaultUser: "Container default",
		workingDirectory: "Working directory",
		invalidConfig: "Use a user or UID[:GID] and an absolute directory.",
		information: "Container information",
		mounts: "Mounts",
		networks: "Networks",
		ports: "Published ports",
		accessHint:
			"Testing and connecting cache a verified pi-env executable in ~/.cache/pi-roam/bin or /tmp. Work access includes this user's mounted files and network.",
		testConnection: "Test connection",
		connected: (cwd: string) => `Connected · ${cwd}`,
		saveReconnect: "Save and reconnect",
		settingsUnavailable: "Container settings unavailable",
		machineGone: "Container machine no longer available",
		notLinux: (os: string) => `Container guest is not Linux: ${os}`,
		unknownRuntime: "Unknown runtime",
		commandFailed: (command: string, detail: string) => `Command failed: ${command}${detail ? `: ${detail}` : ""}`,
		invalidId: "Invalid container ID",
		replaced: "Container stopped or replaced. Refresh and select a running container.",
		invalidFolder: (cwd: string) => `Cannot open the working directory: ${cwd}`,
		noBinary: (cpu: string) => `No Linux pi-env for ${cpu}`,
		cacheResponse: "Unexpected pi-env cache response",
	},
	ja: {
		kindTitle: "コンテナマシン",
		tickEdit: "設定を編集",
		selectAndTest: "実行中のコンテナを選択し、接続をテストしてください。",
		ownerOnly: "コンテナを管理できるのは Pi の所有者のみです。",
		loading: "コンテナを読み込み中…",
		runtime: "ランタイム",
		runningContainer: "実行中のコンテナ",
		noContainers: "実行中のコンテナはありません",
		selectContainer: "コンテナを選択…",
		refresh: "更新",
		unavailable: (id: string) => `保存済みのコンテナ ${id} は利用できないか、置き換えられました。新しい接続先を選択してください。`,
		user: "ユーザー（任意）",
		defaultUser: "コンテナの既定値",
		workingDirectory: "作業ディレクトリ",
		invalidConfig: "ユーザー名または UID[:GID] を指定し、作業ディレクトリには絶対パスを使用してください。",
		information: "コンテナ情報",
		mounts: "マウント",
		networks: "ネットワーク",
		ports: "公開ポート",
		accessHint:
			"テスト時と接続時に、検証済みの pi-env 実行ファイルを ~/.cache/pi-roam/bin または /tmp にキャッシュします。作業権限には、このユーザーがマウントしたファイルとネットワークへのアクセスも含まれます。",
		testConnection: "接続をテスト",
		connected: (cwd: string) => `接続済み · ${cwd}`,
		saveReconnect: "保存して再接続",
		settingsUnavailable: "コンテナ設定を取得できません。",
		machineGone: "このコンテナマシンは利用できなくなりました。",
		notLinux: (os: string) => `コンテナのゲスト OS は Linux ではありません: ${os}`,
		unknownRuntime: "不明なランタイムです。",
		commandFailed: (command: string, detail: string) => `コマンドに失敗しました: ${command}${detail ? `: ${detail}` : ""}`,
		invalidId: "コンテナ ID が無効です。",
		replaced: "コンテナが停止したか、置き換えられました。一覧を更新して実行中のコンテナを選択してください。",
		invalidFolder: (cwd: string) => `作業ディレクトリを開けません: ${cwd}`,
		noBinary: (cpu: string) => `${cpu} 向けの Linux 版 pi-env がありません。`,
		cacheResponse: "pi-env キャッシュから予期しない応答がありました。",
	},
});

export function containerError(message: MessageData) {
	const text = messages.in(undefined).render(message);
	return new PluginError(containerPlugin.id("problem"), text, { message, details: "" });
}

export const pluginTexts = [{
	locale: "ja",
	plugins: {
		[messages.namespace]: {
			title: "コンテナマシン",
			description: "既存の Docker、Podman、Apple のコンテナを Pi Roam のセッションに接続します。",
		},
	},
}];
