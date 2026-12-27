import { type MessageData, type WorkspaceId, plugin, idOf, mayMake } from "@earendil-works/pi-roam/v1";
import {
  useMessages,
  useMessageText,
  ErrorLine,
  useAction,
  useMakeIn,
  useThing,
  useThings,
  useWorkspace,
  SettingsIcon,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";
import { createContext, useContext, useId, useMemo, type ComponentType, type ReactNode } from "react";
import { messages } from "./plugin.ts";
import { ProjectDefaults, Defaults } from "./defaults.ts";
import styles from "./layout.module.css";

// Adapters can name another plugin's rail actions. A rail item alone never makes it a default.
export type SessionProvider = {
  readonly id: string;
  readonly title: MessageData;
  readonly icon?: ComponentType;
  readonly create?: readonly string[];
  readonly delete?: string;
};
export const SessionProviders = plugin("local.studio").registry<
  readonly SessionProvider[],
  readonly SessionProvider[]
>("session-providers", { version: 1 });

type Choice = { provider: SessionProvider; action: RailAction };
type Operation = "create" | "delete";
const read = ["settings"] as const;
const makes = ["makes"] as const;
const inherit = ":inherit";

// Read the two scopes separately: a project may override only one operation.
function useScope(place: WorkspaceId, global: boolean) {
  const { t } = useMessages(messages);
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
  const hold = global ? shared : local;
  const held = hold.kind === "ready" ? hold.held : undefined;
  const edit = held?.can.edit;
  const absent = list.kind === "ready" && !row && !global;
  const parent = useWorkspace(absent ? place : undefined, makes);
  const canMake = absent && parent.kind === "ready" && mayMake(parent.held.data.makes, ProjectDefaults);
  const make = useMakeIn();
  const action = useAction();
  const settings = global
    ? shared.kind === "ready"
      ? (shared.held.data.preferences.sessions ?? {})
      : undefined
    : local.kind === "ready"
      ? local.held.data.settings
      : undefined;
  function save(operation: Operation, value: string) {
    const id = !global && value === inherit ? null : value;
    const patch = operation === "create" ? { createAction: id } : { deleteAction: id };
    if (edit) void action.run((ctx) => edit.setMethods(patch, ctx));
    else if (canMake)
      void action.run((ctx) =>
        make(place, ProjectDefaults, { name: t("methodSettings"), input: patch }, ctx),
      );
  }
  return {
    ready: absent || !!settings,
    absent,
    hasProject: shared.kind === "ready" ? shared.held.data.hasProjectDefaults : undefined,
    create: settings?.createAction ?? null,
    delete: settings?.deleteAction ?? null,
    save,
    disabled: action.pending || !(edit || canMake),
    error:
      action.error ??
      (list.kind === "failed" ? list.error : row && hold.kind === "failed" ? hold.error : undefined),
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
  return { ...methods, project, createId: resolve("create"), deleteId: resolve("delete") };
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
  const providers = useRegistry(SessionProviders);
  const actions = useRegistry(CodingRailActions);
  const value = useMemo(() => {
    const rail = new Map(actions?.map((a) => [a.id, a]));
    const additions = new Map<string, Choice>();
    const removals = new Map<string, Choice>();
    for (const provider of providers ?? []) {
      for (const id of provider.create ?? []) {
        const action = rail.get(id);
        if (action && !additions.has(id)) additions.set(id, { provider, action });
      }
      const action = provider.delete && rail.get(provider.delete);
      if (action && !removals.has(action.id)) removals.set(action.id, { provider, action });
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
  return <Context.Provider value={{ ...value, global }}>{children}</Context.Provider>;
}

export function MethodSettings({ place, name }: { place?: WorkspaceId; name?: string }) {
  const methods = useMethods();
  const { project, global } = methods;
  const scope = project ?? global;
  const { t } = useMessages(messages);
  const text = useMessageText();
  const target = useId();
  function picker(operation: Operation) {
    const choices = methods[operation];
    const label = operation === "create" ? t("defaultCreation") : t("deletionMethod");
    const id = scope[operation] ?? (project ? inherit : "");
    const inherited = global[operation];
    const source = choices.find(({ action }) => action.id === inherited);
    const inheritedLabel = !global.ready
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
          data-studio-default={!project ? operation : undefined}
          data-studio-method={operation === "create" ? place : undefined}
          data-studio-project-delete={operation === "delete" ? place : undefined}
          disabled={!scope.ready || scope.disabled}
          value={id}
          onChange={(e) => scope.save(operation, e.currentTarget.value)}
        >
          {project && (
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
  const fields = (
    <>
      <strong>{name ?? t("global")}</strong>
      <p>{t("sharedMethods")}</p>
      {scope.ready ? (
        <>
          {picker("create")}
          {picker("delete")}
        </>
      ) : (
        <p>{t("unavailable")}</p>
      )}
      <ErrorLine text={scope.error} />
    </>
  );
  if (!project) return <div className={styles.methodSettings}>{fields}</div>;
  if (
    project.ready &&
    !methods.create.length &&
    !methods.delete.length &&
    project.create === null &&
    project.delete === null &&
    !global.create &&
    !global.delete
  )
    return null;
  return (
    <>
      <button
        type="button"
        className={styles.add}
        popoverTarget={target}
        data-studio-project-settings={place}
        data-custom={project.create !== null || project.delete !== null || undefined}
        title={t("methodSettings")}
        aria-label={t("methodSettings")}
      >
        <SettingsIcon />
      </button>
      <div id={target} popover="auto" className={`${styles.preferences} ${styles.methodSettings}`}>
        {fields}
      </div>
    </>
  );
}
