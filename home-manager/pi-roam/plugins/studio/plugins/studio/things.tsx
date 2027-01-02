import { Button, IconButton } from "@earendil-works/elanor-react";
import { oneOf, type ManagedRow, type ThingId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  AddThing,
  AppsIcon,
  CheckIcon,
  ChevronRightIcon,
  EditIcon,
  ErrorLine,
  ExpandMoreIcon,
  ManageDialog,
  Menu,
  MoreHorizIcon,
  MoveDialog,
  MoveUpIcon,
  PersonAddIcon,
  RowSheet,
  SettingsIcon,
  plugin,
  useKindIcon,
  useLinks,
  useManagedThings,
  useMessages,
  useNames,
  usePageSlot,
  usePopup,
  useRegistry,
  useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import { createContext, useContext, useState, type ReactNode, type RefObject } from "react";
import { Studio } from "./plugin.ts";
import { messages } from "./messages.ts";
import styles from "./layout.module.css";

export const destination = { kind: "app", app: Studio } as const;
export const CreationTarget = createContext<{
  place: WorkspaceId;
  button: RefObject<HTMLButtonElement | null>;
  onSelect: () => void;
  onRemoved: (id: WorkspaceId) => void;
  selected: ThingId | undefined;
  openSide: ((thing: ThingId) => void) | undefined;
  reveal: number;
} | null>(null);

const modes = ["sessionsOnly", "content", "allThings"] as const;
const display = plugin("uesyn.studio").pageSlot<(typeof modes)[number]>("things", {
  initial: "content",
  stored: { version: 1, schema: oneOf(...modes) },
});

export function ThingFilter() {
  const { t } = useMessages(messages);
  const [mode, set] = usePageSlot(display);
  return (
    <Menu.Root>
      <Menu.Trigger
        render={<IconButton data-studio-filter="" aria-label={t("showThings")} title={t(mode)} />}
      >
        <AppsIcon />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="end">
          <Menu.Popup>
            {modes.map((value) => (
              <Menu.Item
                key={value}
                data-studio-filter-mode={value}
                icon={mode === value ? <CheckIcon /> : undefined}
                onClick={() => set(value)}
              >
                {t(value)}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function NewThing({ place }: { place: WorkspaceId }) {
  const { t } = useMessages(messages);
  const access = useWorkspace(place, ["makes"]);
  const [show, set] = useState(false);
  const links = useLinks();
  const target = useContext(CreationTarget);
  if (access.kind !== "ready" || !access.held.can.make || !access.held.data.makes.length) return null;
  return (
    <>
      <IconButton
        className={styles.add}
        data-studio-new-in={place}
        title={t("newIn")}
        aria-label={t("newIn")}
        onClick={() => set(true)}
      >
        <MoreHorizIcon />
      </IconButton>
      {show && (
        <AddThing
          workspace={place}
          onClose={() => set(false)}
          onAdded={(added) => {
            set(false);
            target?.onSelect();
            links.open(added.kind === "thing" ? { ...added, workspace: place } : added, destination);
          }}
        />
      )}
    </>
  );
}

function ThingRow({ row, place, session }: { row: ManagedRow; place: WorkspaceId; session: boolean }) {
  const target = useContext(CreationTarget);
  const { t } = useMessages(messages);
  const links = useLinks();
  const Icon = useKindIcon()(row.kind);
  const name = useNames().thing(row.kind, row.name);
  const address = { kind: "thing", workspace: place, thing: row.thing } as const;
  const popup = usePopup();
  const [dialog, setDialog] = useState<"rename" | "share" | "move">();
  const close = () => setDialog(undefined);
  // Only read management capabilities while a menu or sheet needs them.
  const own = useWorkspace(popup.open || dialog ? place : undefined, []);
  const can = own.kind === "ready" ? own.held.can : undefined;
  const rename = can?.rename;
  const move = can?.move && row.letIn && row.shares && row.places && !row.fixed && !row.kept;
  const manage = () => links.open(address, { kind: "settings" });
  return (
    <li className={styles.sessionRow}>
      <Button
        hierarchy="tertiary"
        className={styles.session}
        title={name}
        data-studio-content-row={row.thing}
        aria-current={target?.selected === row.thing || undefined}
        onClick={() => {
          target?.onSelect();
          if (!row.letIn) manage();
          else links.open(address, destination);
        }}
      >
        <Icon />
        <span className={styles.label}>{name}</span>
      </Button>
      <Menu.Root popup={popup}>
        <Menu.Trigger
          render={
            <IconButton
              className={styles.more}
              aria-label={t("sessionActions", name)}
              data-studio-more={row.thing}
            />
          }
        >
          <MoreHorizIcon />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end">
            <Menu.Popup>
              {!session && row.letIn && target?.openSide && (
                <Menu.Item data-studio-side={row.thing} onClick={() => target.openSide?.(row.thing)}>
                  {t("toSide")}
                </Menu.Item>
              )}
              {rename && (
                <Menu.Item icon={<EditIcon />} onClick={() => setDialog("rename")}>
                  {t("renameSession")}
                </Menu.Item>
              )}
              {move && (
                <Menu.Item icon={<MoveUpIcon />} onClick={() => setDialog("move")}>
                  {t("moveSession")}
                </Menu.Item>
              )}
              {row.shares && (
                <Menu.Item icon={<PersonAddIcon />} onClick={() => setDialog("share")}>
                  {t("shareSession")}
                </Menu.Item>
              )}
              <Menu.Item icon={<SettingsIcon />} onClick={manage}>
                {t("manageThing")}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      {dialog === "rename" && rename && (
        <RowSheet
          Icon={Icon}
          title={name}
          line={t("renameSession")}
          rename="only"
          onRename={(name, ctx) => rename.renameThing({ thing: row.thing, name }, ctx)}
          onClose={close}
        >
          {() => null}
        </RowSheet>
      )}
      {dialog === "share" && row.shares && (
        <ManageDialog workspace={place} thing={row.thing} onClose={close} />
      )}
      {dialog === "move" && move && (
        <MoveDialog
          moving="thing"
          from={place}
          thing={row.thing}
          kind={row.kind}
          name={name}
          onClose={close}
        />
      )}
    </li>
  );
}

type ThingsProps = { place: WorkspaceId; children?: (toggle: ReactNode) => ReactNode };
export function Things(props: ThingsProps) {
  const [mode] = usePageSlot(display);
  return mode === "sessionsOnly" ? props.children?.(null) : <Listed {...props} all={mode === "allThings"} />;
}

function Listed({ place, children, all }: ThingsProps & { all: boolean }) {
  const held = useManagedThings(place, { from: "here" });
  const pages = useRegistry(ThingPages);
  const { t } = useMessages(messages);
  const [expanded, set] = useState(false);
  const rows =
    held.kind === "ready"
      ? held.rows.filter((row) => !row.hidden && (all || !!pages?.get(row.kind)?.value.views.length))
      : [];
  const items = rows.map((row) => <ThingRow key={row.thing} place={place} row={row} session={!!children} />);
  if (!children)
    return held.kind === "failed" ? (
      <li>
        <ErrorLine text={held.error} />
      </li>
    ) : (
      items
    );
  return (
    <>
      {children(
        rows.length > 0 && (
          <IconButton
            className={styles.disclosure}
            aria-expanded={expanded}
            data-studio-expand={place}
            aria-label={t("showThings")}
            onClick={() => set(!expanded)}
          >
            {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
          </IconButton>
        ),
      )}
      {expanded && rows.length > 0 && (
        <li className={styles.nested}>
          <ul>{items}</ul>
        </li>
      )}
    </>
  );
}
