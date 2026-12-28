import { type MessageData, type WorkspaceId, plugin, idOf, type Static } from "@earendil-works/pi-roam/v1";
import {
  useMessages,
  useMessageText,
  ErrorLine,
  useAction,
  useMakeState,
  type MakeProps,
  type ThingSettingsProps,
  RowNote,
  useThing,
  useThings,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { createContext, useContext, useState, useMemo, type ComponentType, type ReactNode } from "react";
import { messages } from "./plugin.ts";
import { ProjectDefaults, Defaults, MethodChange } from "./defaults.ts";
import styles from "./layout.module.css";

// Adapters can name another plugin's rail actions. A rail item alone never makes it a default.
export type SessionProvider = {
  readonly id: string;
  readonly title: MessageData;
  readonly icon?: ComponentType;
  readonly create?: string;
  readonly delete?: string;
};
export const SessionProviders = plugin("local.studio").registry<
  readonly SessionProvider[],
  readonly SessionProvider[]
>("session-providers", { version: 2 });

type Choice = { provider: SessionProvider; action: RailAction };
type Operation = "create" | "delete";
const read = ["settings"] as const;
const inherit = ":inherit";

// Read the two scopes separately: a project may override only one operation.
function useScope(place: WorkspaceId, global: boolean) {
  const kind = global ? Defaults : ProjectDefaults;
  const list = useThings(place, global ? { kind } : { kind, from: "here" });
  const row = list.kind === "ready" ? list.rows[0] : undefined;
  const shared = useThing(Defaults, place, global && row ? idOf(Defaults, row) : undefined, [
    "preferences",
    "hasProjectDefaults",
  ]);
  const local = useThing(
    ProjectDefaults,
    place,
    !global && row ? idOf(ProjectDefaults, row) : undefined,
    read,
  );
  const absent = list.kind === "ready" && !row && !global;
  const settings = global
    ? shared.kind === "ready"
      ? (shared.held.data.preferences.sessions ?? {})
      : undefined
    : local.kind === "ready"
      ? local.held.data.settings
      : undefined;
  return {
    ready: absent || !!settings,
    absent,
    hasProject: shared.kind === "ready" ? shared.held.data.hasProjectDefaults : undefined,
    create: settings?.createAction ?? null,
    delete: settings?.deleteAction ?? null,
  };
}
type Scope = ReturnType<typeof useScope>;
const Context = createContext<{ create: Choice[]; delete: Choice[]; global: Scope } | null>(null);
const ProjectScope = createContext<Scope | null>(null);
export function useMethods() {
  const methods = useContext(Context)!;
  const project = useContext(ProjectScope);
  const { global } = methods;
  function resolve(key: Operation) {
    if (project && !project.ready) return undefined;
    return project?.[key] ?? (global.ready ? (global[key] ?? "") : undefined);
  }
  return { ...methods, createId: resolve("create"), deleteId: resolve("delete") };
}
export function ProjectMethods({ place, children }: { place: WorkspaceId; children: ReactNode }) {
  const scope = useScope(place, false);
  const methods = useContext(Context)!;
  const global = useScope(place, true);
  // A local list may be empty because the override is private, not absent.
  const project = scope.absent && global.hasProject !== false ? { ...scope, ready: false } : scope;
  return (
    <Context.Provider value={{ ...methods, global }}>
      <ProjectScope.Provider value={project}>{children}</ProjectScope.Provider>
    </Context.Provider>
  );
}
export function SessionMethods({ pi, children }: { pi: WorkspaceId; children: ReactNode }) {
  const global = useScope(pi, true);
  const choices = useChoices();
  return <Context.Provider value={{ ...choices, global }}>{children}</Context.Provider>;
}

function useChoices() {
  const providers = useRegistry(SessionProviders);
  const actions = useRegistry(CodingRailActions);
  return useMemo(() => {
    const rail = new Map(actions?.map((a) => [a.id, a]));
    const additions = new Map<string, Choice>();
    const removals = new Map<string, Choice>();
    for (const provider of providers ?? []) {
      const create = provider.create && rail.get(provider.create);
      const remove = provider.delete && rail.get(provider.delete);
      if (create && !additions.has(create.id)) additions.set(create.id, { provider, action: create });
      if (remove && !removals.has(remove.id)) removals.set(remove.id, { provider, action: remove });
    }
    // Never run an ambiguously classified operation, especially from a project's + button.
    for (const id of removals.keys()) {
      if (additions.delete(id)) removals.delete(id);
    }
    return {
      create: [...additions.values()],
      delete: [...removals.values()],
    };
  }, [providers, actions]);
}

type Patch = Static<typeof MethodChange>;

export function ProjectMake({ workspace, prefill, blocked, onState }: MakeProps<Patch>) {
  const [values, set] = useState<Patch>(prefill ?? {});
  useMakeState(onState, () => ({ kind: "ready", input: values }), [values]);
  return (
    <ProjectFields
      place={workspace}
      values={values}
      disabled={blocked}
      save={(patch) => set((current) => ({ ...current, ...patch }))}
    />
  );
}

export function ProjectSettings({
  workspace,
  held,
  readOnly,
}: ThingSettingsProps<typeof ProjectDefaults, readonly ["settings"]>) {
  const action = useAction(held);
  const edit = readOnly ? undefined : held.can.edit;
  return (
    <>
      <ProjectFields
        place={workspace}
        values={held.data.settings}
        disabled={!edit || action.pending}
        save={(patch) => edit && void action.run((ctx) => edit.setMethods(patch, ctx))}
      />
      <ErrorLine text={action.error} />
    </>
  );
}

export function GlobalSettings({
  held,
  readOnly,
}: ThingSettingsProps<typeof Defaults, readonly ["preferences"]>) {
  const action = useAction(held);
  const edit = readOnly ? undefined : held.can.edit;
  return (
    <>
      <Fields
        values={held.data.preferences.sessions ?? {}}
        disabled={!edit || action.pending}
        save={(patch) => edit && void action.run((ctx) => edit.setMethods(patch, ctx))}
      />
      <ErrorLine text={action.error} />
    </>
  );
}

type FieldProps = { values: Patch; disabled: boolean; save: (patch: Patch) => void };
function ProjectFields({ place, ...props }: FieldProps & { place: WorkspaceId }) {
  const global = useScope(place, true);
  return <Fields {...props} place={place} global={global} />;
}

function Fields({
  values,
  disabled,
  save,
  place,
  global,
}: FieldProps & { place?: WorkspaceId; global?: Scope }) {
  const methods = useChoices();
  const { t } = useMessages(messages);
  const text = useMessageText();
  function picker(operation: Operation) {
    const choices = methods[operation];
    const label = operation === "create" ? t("defaultCreation") : t("deletionMethod");
    const key = operation === "create" ? "createAction" : "deleteAction";
    const id = values[key] ?? (place ? inherit : "");
    const inherited = global?.[operation];
    const source = choices.find(({ action }) => action.id === inherited);
    const inheritedLabel = !global?.ready
      ? t("unavailable")
      : !inherited
        ? t("standard")
        : source
          ? text(source.action.title)
          : t("unavailableMethod");
    return (
      <label>
        {label}
        <select
          aria-label={label}
          data-studio-default={!place ? operation : undefined}
          data-studio-method={operation === "create" ? place : undefined}
          data-studio-project-delete={operation === "delete" ? place : undefined}
          disabled={disabled}
          value={id}
          onChange={(e) =>
            save({ [key]: place && e.currentTarget.value === inherit ? null : e.currentTarget.value })
          }
        >
          {place && (
            <option value={inherit}>
              {t("inheritMethod")} · {inheritedLabel}
            </option>
          )}
          <option value="">{t("standard")}</option>
          {id && id !== inherit && !choices.some(({ action }) => action.id === id) && (
            <option value={id} disabled>
              {t("unavailableMethod")} · {id}
            </option>
          )}
          {choices.map(({ provider, action }) => (
            <option value={action.id} key={action.id} title={`${provider.id} → ${action.id}`}>
              {text(provider.title) === text(action.title)
                ? text(provider.title)
                : `${text(provider.title)} / ${text(action.title)}`}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className={styles.methodSettings}>
      <RowNote>{t("sharedMethods")}</RowNote>
      {picker("create")}
      {picker("delete")}
    </div>
  );
}
