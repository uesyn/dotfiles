import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  ErrorLine,
  type MakeProps,
  type ThingSettingsProps,
  useAction,
  useMakeState,
  useOverriddenStart,
  useThing,
  useThings,
  useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DockSettings, initial, type Config } from "./settings.ts";

const keys = ["config"] as const;
export function useDockSettings(place: WorkspaceId) {
  const list = useThings(place, { kind: DockSettings });
  const row = list.kind === "ready" ? list.rows.findLast((r) => !r.hidden) : undefined;
  const current = useThing(DockSettings, place, row && idOf(DockSettings, row), keys);
  return current.kind === "ready" ? current.held.data.config : undefined;
}

export function Make(props: MakeProps<Config>) {
  return props.overrides === undefined ? (
    <Start {...props} config={initial} />
  ) : (
    <Override {...props} thing={props.overrides} />
  );
}
function Override(props: MakeProps<Config> & { thing: NonNullable<MakeProps<Config>["overrides"]> }) {
  const { start } = useOverriddenStart(
    DockSettings,
    props.workspace,
    props.thing,
    keys,
    (data) => data.config,
    initial,
  );
  return start && <Start {...props} config={start} />;
}
function Start({ onState, config }: MakeProps<Config> & { config: Config }) {
  useMakeState(onState, () => ({ kind: "ready", input: config }), [config]);
  return <p>Create a copy of these settings, then edit it here.</p>;
}

const labels = {
  rightEnabled: "Right dock",
  bottomEnabled: "Bottom dock",
  shortcutsEnabled: "Shortcut bar",
  showIcons: "Show icons",
  showLabels: "Show labels",
  showOnMobile: "Show on mobile",
};
const lists = {
  rightItems: "Right tabs",
  bottomItems: "Bottom tabs",
  shortcutItems: "Shortcuts (null for all)",
  defaultIcons: "Icon overrides",
};
export function Preferences({ held, readOnly }: ThingSettingsProps<typeof DockSettings>) {
  const config = useWatch(held.can.read?.config);
  const edit = readOnly ? undefined : held.can.edit;
  const action = useAction(held);
  if (!config) return null;
  const change = (patch: Partial<Config>) => edit && action.run((ctx) => edit.change(patch, ctx));
  return (
    <fieldset disabled={!edit || action.pending}>
      {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
        <div key={k}>
          <label>
            <input
              type="checkbox"
              name={k}
              checked={config[k]}
              onChange={(e) => change({ [k]: e.target.checked })}
            />
            {labels[k]}
          </label>
        </div>
      ))}
      <label>
        Right width (%){" "}
        <input
          type="number"
          name="rightWidth"
          min={25}
          max={65}
          key={"w" + config.rightWidth}
          defaultValue={config.rightWidth}
          onBlur={(e) => {
            if (e.target.validity.valid && e.target.value) change({ rightWidth: e.target.valueAsNumber });
          }}
          required
        />
      </label>
      <label>
        Bottom height (%){" "}
        <input
          type="number"
          min={16}
          max={70}
          key={"h" + config.bottomHeight}
          defaultValue={config.bottomHeight}
          onBlur={(e) => {
            if (e.target.validity.valid && e.target.value) change({ bottomHeight: e.target.valueAsNumber });
          }}
          required
        />
      </label>
      {(Object.keys(lists) as (keyof typeof lists)[]).map((k) => (
        <JsonField
          key={k + JSON.stringify(config[k])}
          label={lists[k]}
          value={JSON.stringify(config[k])}
          save={(value) => change({ [k]: value })}
        />
      ))}
      {action.error && <ErrorLine text={action.error} />}
    </fieldset>
  );
}
function JsonField({ label, value, save }: { label: string; value: string; save: (value: unknown) => void }) {
  const [text, set] = useState(value);
  const [invalid, fail] = useState(false);
  return (
    <div>
      <label>
        {label} (JSON)
        <textarea
          style={{ width: "100%" }}
          value={text}
          onChange={(e) => {
            set(e.target.value);
            fail(false);
          }}
        />
      </label>
      <button
        type="button"
        disabled={text === value}
        onClick={() => {
          try {
            save(JSON.parse(text));
          } catch {
            fail(true);
          }
        }}
      >
        Apply
      </button>
      {invalid && <span role="alert">Invalid JSON</span>}
    </div>
  );
}
