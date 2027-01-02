import { Button, IconButton } from "@earendil-works/elanor-react";
import {
  appendedPath,
  fromHome,
  lastName,
  matchesWords,
  parentPath,
  pathOf,
  pathParts,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { Files, FolderListing } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import {
  AddIcon,
  ArrowUpwardIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChoiceRow,
  ErrorLine,
  FolderIcon,
  HistoryIcon,
  HomeIcon,
  InputRow,
  NotAvailable,
  PickRow,
  type PlainAccess,
  RowList,
  RowNote,
  SearchField,
  SheetFrame,
  SwitchRow,
  useAction,
  useHeld,
  useMessages,
  useMessageText,
  useScreenId,
  useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { useLayoutEffect, useRef, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./filer.module.css";

type Props = {
  workspace: WorkspaceId;
  location: Location | null;
  pick: (value: Location) => void;
  close: () => void;
};
const homeRead = ["home", "access"] as const;
const listingRead = ["entries", "status"] as const;

export function Browser({
  workspace,
  location,
  pick,
  close,
  start,
  needsFolder,
}: Props & {
  start: MachineId | undefined;
  needsFolder: boolean;
}) {
  const { t } = useMessages(messages);
  const machines = useMachines(workspace);
  const devices = useThings(workspace, { kind: ThisDevice });
  const [selected, select] = useState<MachineId | undefined>(start);
  const rows =
    machines.kind === "ready" ? machines.rows.filter((m) => m.access === "use" && m.status === "ready") : [];
  const device = devices.kind === "ready" ? devices.rows[0]?.thing : undefined;
  const machine = rows.find((m) => m.machine === (selected ?? device))?.machine;
  // Once a machine is selected, the default device no longer controls this browser.
  const source = machines.kind !== "ready" ? machines : selected === undefined ? devices : machines;
  return (
    <SheetFrame title={t("select")} onClose={close}>
      <div className={styles.stack} data-location-browser="">
        {needsFolder && <RowNote>{t("needsFolder")}</RowNote>}
        <RowList>
          <PickRow
            label={t("machine")}
            placeholder={source.kind === "loading" ? t("loading") : t("offline")}
            value={machine ?? ""}
            options={rows.map((m) => ({ value: m.machine, label: m.name }))}
            onPick={(id) => select(rows.find((m) => m.machine === id)?.machine)}
          />
        </RowList>
        {machine ? (
          <Folders
            key={JSON.stringify([workspace, machine])}
            workspace={workspace}
            machine={machine}
            location={location}
            pick={pick}
            close={close}
          />
        ) : source.kind === "failed" ? (
          <ErrorLine text={source.error} />
        ) : source.kind === "unavailable" ? (
          source.why ? <RowNote>{source.why}</RowNote> : <NotAvailable />
        ) : source.kind === "loading" ? (
          <RowNote>{t("loading")}</RowNote>
        ) : !rows.length ? (
          <RowNote>{t("noMachines")}</RowNote>
        ) : (
          <RowNote>{t("offline")}</RowNote>
        )}
      </div>
    </SheetFrame>
  );
}

// The path key remounts this element on navigation. A stable ref leaves manual scrolling alone.
function revealCurrentFolder(el: HTMLDivElement | null) {
  if (el) el.scrollLeft = el.scrollWidth;
}

function Folders({ workspace, machine, location, pick, close }: Props & { machine: MachineId }) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const files = useHeld(Files, { workspace, machine }, homeRead, { required: true });
  const held = files.kind === "ready" ? files.held : undefined;
  const action = useAction(held);
  const read = held?.data.home;
  const home = read?.kind === "found" ? read.home : undefined;
  const start = location?.machine === machine ? location.folder : home;
  const [trail, setTrail] = useState<string[]>([]);
  const [index, move] = useState(0);
  const path = trail[index] ?? start;
  const [hidden, showHidden] = useState(false);
  if (!held || !path || held.data.access.kind !== "use") {
    if (files.kind === "loading") return <RowNote>{t("loading")}</RowNote>;
    if (read?.kind === "failed" && held)
      return (
        <>
          <ErrorLine text={action.error ?? (read.message ? text(read.message) : read.details)} />
          <Button disabled={action.pending} onClick={() => void action.run((ctx) => held.plain.refresh({}, ctx))}>
            {t("retry")}
          </Button>
        </>
      );
    return (
      <ErrorLine
        text={files.kind === "failed" ? files.error : files.kind === "unavailable" ? files.why : t("offline")}
      />
    );
  }
  function go(next: string) {
    if (!path || path === next) return;
    setTrail([...(trail.length ? trail.slice(0, index + 1) : [path]), next]);
    move(index + 1);
  }
  const parent = parentPath(path);
  const parts = pathParts(path);
  const crumbs = parts
    ? [parts.root, ...parts.names].map((name, i) => ({
        name,
        target: pathOf({ ...parts, names: parts.names.slice(0, i) }),
      }))
    : [];
  const recent = [...new Set(trail.slice(0, index).reverse())].filter((p) => p !== home && p !== path).slice(0, 5);
  return (
    <>
      <div className={styles.bar}>
        <IconButton aria-label={t("back")} data-location-back="" disabled={!index} onClick={() => move(index - 1)}>
          <ChevronLeftIcon />
        </IconButton>
        <IconButton aria-label={t("forward")} disabled={index + 1 >= trail.length} onClick={() => move(index + 1)}>
          <ChevronRightIcon />
        </IconButton>
        <IconButton
          aria-label={t("up")}
          disabled={!parent || parent === path}
          onClick={() => parent && go(parent)}
        >
          <ArrowUpwardIcon />
        </IconButton>
        <div className={styles.crumbs} data-location-crumbs="" key={path} ref={revealCurrentFolder}>
          {crumbs.map(({ name, target }) => (
            <Button hierarchy="tertiary" key={target} onClick={() => go(target)}>
              {name}
            </Button>
          ))}
        </div>
      </div>
      <div className={styles.body}>
        <aside className={styles.places} aria-label={t("places")}>
          <RowList>
            {home && <ChoiceRow name={t("home")} Icon={HomeIcon} onChoose={() => go(home)} />}
            {recent.length > 0 && <RowNote>{t("recent")}</RowNote>}
            {recent.map((p) => (
              <ChoiceRow
                key={p}
                Icon={HistoryIcon}
                name={lastName(p) || p}
                description={home ? (fromHome(p, home) ?? p) : p}
                onChoose={() => go(p)}
              />
            ))}
          </RowList>
        </aside>
        <Listing
          api={held.plain}
          key={path}
          {...{ workspace, machine, path, hidden, showHidden, go, pick, close }}
        />
      </div>
    </>
  );
}

type ListingProps = Omit<Props, "location"> & {
  api: PlainAccess<typeof Files>;
  path: string;
  machine: MachineId;
  hidden: boolean;
  showHidden: (value: boolean) => void;
  go: (next: string) => void;
};

function Listing({ api, workspace, machine, path, hidden, showHidden, go, pick, close }: ListingProps) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const screen = useScreenId();
  const list = useHeld(
    FolderListing,
    { workspace, machine, path, folders: true, hidden, screen },
    listingRead,
    { required: true },
  );
  const held = list.kind === "ready" ? list.held : undefined;
  // A late folder() or makeFolder() from a previous machine/path must not change the draft.
  const current = useRef(false);
  useLayoutEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  // Paging/retrying belongs to FolderListing. Resolving or creating the target belongs
  // to Files and must remain independent of the list, even when hidden changes.
  const listing = useAction(held);
  const target = useAction(api);
  const [query, filter] = useState("");
  const [name, edit] = useState<string>();
  const { status, entries } = held?.data ?? {};
  const words = query.trim();
  const rows = words ? entries?.rows.filter((row) => matchesWords(row.name, words)) : entries?.rows;
  const ready = status?.kind === "read" && !target.pending;
  const child =
    name?.trim() && !/[\\/\0]/.test(name) && !/^\.{1,2}$/.test(name.trim())
      ? appendedPath(path, name.trim())
      : undefined;
  return (
    <fieldset className={styles.stack} aria-label={t("folders")} disabled={target.pending && name !== undefined}>
      <SearchField placeholder={t("filter")} clearLabel={t("clear")} value={query} onChange={filter} />
      <div className={styles.entries}>
        {list.kind === "unavailable" ? (
          <ErrorLine text={list.why} />
        ) : list.kind === "failed" ? (
          <ErrorLine text={list.error} />
        ) : status?.kind === "failed" && held ? (
          <>
            <ErrorLine text={status.message ? text(status.message) : status.details} />
            <Button disabled={listing.pending} onClick={() => void listing.run((ctx) => held.plain.refresh({}, ctx))}>
              {t("retry")}
            </Button>
          </>
        ) : (
          <RowList>
            {rows?.map((row) => (
              <ChoiceRow
                key={row.path}
                Icon={FolderIcon}
                name={row.name}
                end={<ChevronRightIcon />}
                data={{ "data-location-child": row.name }}
                onChoose={() => go(row.path)}
              />
            ))}
            {entries?.moreAfter && held ? (
              <ChoiceRow
                Icon={undefined}
                name={t("more")}
                disabled={listing.pending}
                onChoose={() => void listing.run((ctx) => held.plain.more({}, ctx))}
              />
            ) : (
              !rows?.length && <RowNote>{t(status?.kind === "read" ? "empty" : "loading")}</RowNote>
            )}
          </RowList>
        )}
      </div>
      {listing.error && <ErrorLine text={listing.error} />}
      <RowList>
        <SwitchRow
          data={{ "data-location-hidden": "" }}
          label={t("hidden")}
          checked={hidden}
          onChange={showHidden}
        />
        {name === undefined ? (
          <ChoiceRow Icon={AddIcon} name={t("newFolder")} disabled={!ready} onChoose={() => edit("")} />
        ) : (
          <InputRow label={t("folderName")} value={name} onChange={edit} />
        )}
      </RowList>
      <div className={styles.path} data-location-path="" aria-live="polite">
        {path}
      </div>
      {target.error && <ErrorLine text={target.error} />}
      <div className={styles.actions}>
        <Button hierarchy="tertiary" onClick={() => (name === undefined ? close() : edit(undefined))}>
          {t("cancel")}
        </Button>
        {name !== undefined ? (
          <Button
            hierarchy="primary"
            disabled={!child || !ready}
            onClick={() => {
              if (child)
                void target.run(async (ctx) => {
                  const folder = await api.makeFolder({ path: child }, ctx);
                  if (current.current) go(folder);
                });
            }}
          >
            {t("makeFolder")}
          </Button>
        ) : (
          <Button
            hierarchy="primary"
            data-location-pick=""
            disabled={!ready}
            onClick={() => {
              void target.run(async (ctx) => {
                const folder = await api.folder({ path }, ctx);
                if (current.current) pick({ machine, folder });
              });
            }}
          >
            {t("use")}
          </Button>
        )}
      </div>
    </fieldset>
  );
}
