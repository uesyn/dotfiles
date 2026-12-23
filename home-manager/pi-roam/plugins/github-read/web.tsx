import { useState } from "react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
  SettingsEthernetIcon,
  thingPage,
  type ThingSettingsProps,
  useAction,
  useMe,
  ErrorLine,
} from "@earendil-works/pi-roam/v1/web";
import { Connection, messages } from "./contract.ts";

import { allNames } from "./features.ts";
const read = ["configuration", "disabled", "hasPat"] as const;
export default defineFacet((_host, self) => {
  thingPage(self, Connection, {
    title: messages.message("title"),
    icon: SettingsEthernetIcon,
    views: [],
    configuration: true,
    settings: { component: Settings, read },
  });
  self.contribute(Translations, messages.translations);
});

function Settings(props: ThingSettingsProps<typeof Connection, typeof read>) {
  const { configuration } = props.held.data;
  return (
    <Form
      key={JSON.stringify([props.thing, props.workspace, configuration])}
      {...props}
    />
  );
}

function Form({
  held,
  readOnly,
}: ThingSettingsProps<typeof Connection, typeof read>) {
  const config = held.data.configuration;
  const [origin, setOrigin] = useState(config.origin || "https://github.com");
  const [credential, setCredential] = useState("");
  const hasPat = held.data.hasPat;
  const sameHost = origin.trim() === config.origin;
  const canKeep = hasPat && sameHost;
  const allowAnonymous = !hasPat && origin.trim() === "https://github.com";
  const [message, setMessage] = useState("");
  const action = useAction(held);
  const me = useMe();
  const edit =
    me?.kind === "person" && me.owner && !readOnly ? held.can.edit : undefined;
  const inputStyle = {
    display: "block",
    width: "100%",
    padding: "6px",
    color: "inherit",
    background: "transparent",
    border: "1px solid currentColor",
    borderRadius: 5,
  } as const;
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <strong>
        {config.origin
          ? `設定済み · ${config.origin} · ${hasPat ? "PAT保存済み" : "匿名"}`
          : "未設定"}
      </strong>
      <p>
        この場所の直下のセッションに読み取りを許可します。サブWorkspaceには継承されません。保存はPi所有者のみ。
      </p>
      <label>
        GitHub URL（HTTPS、パスなし）
        <input
          style={inputStyle}
          disabled={!edit || action.pending}
          value={origin}
          onChange={(e) => {
            setOrigin(e.target.value);
            setCredential("");
          }}
        />
      </label>
      <p>
        {config.repositories
          ? "現在は旧設定のリポジトリ制限が有効です。PATを再入力して保存すると、PATで読み取れる全リポジトリが対象になります。"
          : "PATなしではGitHub.comの公開情報のみ、PATありではその権限で読み取れるリポジトリが対象です。"}
      </p>
      {edit && (
        <>
          <label>
            <small>
              必要に応じてPATにActions、Contents、Deploymentsの読み取り権限を付与してください。
            </small>
            <br />
            読み取り専用 PAT{" "}
            {canKeep
              ? "（空欄で保存すると変更なし）"
              : allowAnonymous
                ? "（任意・空欄で匿名）"
                : "（必須）"}
            {hasPat && !sameHost && (
              <p>
                接続先を変更する場合は新しいPATが必要です。GitHub.comで匿名にするには、既存の接続を削除してから保存してください。
              </p>
            )}
            <input
              style={inputStyle}
              disabled={action.pending}
              type="password"
              autoComplete="new-password"
              value={credential}
              onChange={(e) => setCredential(e.target.value)}
            />
          </label>
          <p>
            送信先:{" "}
            {origin === "https://github.com"
              ? "https://api.github.com"
              : `${origin}/api/v3`}{" "}
            — 信頼するサーバーだけを指定してください。
          </p>
          <button
            disabled={
              (!credential.trim() && !canKeep && !allowAnonymous) ||
              !origin.trim() ||
              action.pending
            }
            onClick={async () => {
              setMessage("");
              const result = await action.run((ctx) =>
                !credential.trim()
                  ? edit.saveSettings({ origin: origin.trim() }, ctx)
                  : edit.configure(
                      {
                        configuration: {
                          origin: origin.trim(),
                          repositories: "",
                        },
                        credential: credential.trim(),
                      },
                      ctx,
                    ),
              );
              setCredential("");
              if (result.kind === "done") setMessage("保存しました");
            }}
          >
            {config.repositories && credential.trim()
              ? "全リポジトリを対象にして保存"
              : "接続設定を保存"}
          </button>
          {config.origin && (
            <button
              disabled={action.pending}
              onClick={() => {
                setCredential("");
                void action.run((ctx) => edit.disconnect(ctx));
              }}
            >
              {hasPat ? "接続設定と保存したPATを削除" : "接続設定を削除"}
            </button>
          )}
        </>
      )}
      <details>
        <summary>
          利用できるツール（{allNames.length - held.data.disabled.length}/
          {allNames.length}）
        </summary>
        <p>
          この接続での呼び出しに即時反映します。PATの再入力は不要です。接続を指定しない匿名取得や他の接続には適用されません。
        </p>
        <p>
          ログは自動マスク後も機密情報が残る場合があります。信頼できる環境でのみ有効にしてください。
        </p>
        {allNames.map((tool) => (
          <label key={tool} style={{ display: "block", padding: "4px 0" }}>
            <input
              type="checkbox"
              disabled={!edit || action.pending}
              checked={!held.data.disabled.includes(tool)}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                if (edit)
                  void action.run((ctx) => edit.switchTool({ tool, on }, ctx));
              }}
            />{" "}
            {tool}
          </label>
        ))}
      </details>
      <span>{message}</span>
      <ErrorLine text={action.error} />
    </div>
  );
}
