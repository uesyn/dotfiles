import { Button, IconButton } from "@earendil-works/elanor-react";
import { defineFacet, fromHome, Translations } from "@earendil-works/pi-roam/v1";
import { ThisDevice, type MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import type { LocationChoice, LocationChoiceOrNull } from "@earendil-works/pi-roam/v1/sessions";
import {
  ChevronRightIcon,
  componentOf,
  Components,
  ComputerIcon,
  FolderOpenIcon,
  KeyboardArrowDownIcon,
  PluginTexts,
  useHeld,
  useMessages,
  useMessageText,
  useSheet,
  useThings,
} from "@earendil-works/pi-roam/v1/web";
import {
  CommandGroup,
  CommandItem,
  useCommandMenuQuery,
  useOpenCommandMenu,
} from "@earendil-works/pi-roam/v1/web/commands";
import { useMachines } from "@earendil-works/pi-roam/v1/web/environments";
import { LocationPage, LocationPicker, type LocationPickerProps } from "@earendil-works/pi-roam/v1/web/sessions";
import { useState } from "react";
import { Browser } from "./browser.tsx";
import { messages, pluginTexts } from "./messages.ts";
import styles from "./filer.module.css";

// Keep typed queries entirely with Sessions (including Enter and Tab completion).
function Browse({ open }: { open: () => void }) {
  const { t } = useMessages(messages);
  const query = useCommandMenuQuery();
  if (query.trim()) return null;
  return (
    <CommandGroup title={messages.message("select")}>
      <CommandItem title={t("browse")} icon={FolderOpenIcon} onPick={open} />
    </CommandGroup>
  );
}

function choiceOf(props: LocationPickerProps): LocationChoiceOrNull {
  if (props.takes === "choice") return props.value;
  return props.value && { kind: "folder", location: props.value };
}

function Picker(props: LocationPickerProps) {
  const { t } = useMessages(messages);
  const { workspace, preset, look } = props;
  const open = useOpenCommandMenu();
  const sheet = useSheet();
  const choice = choiceOf(props);
  const location = choice?.kind === "folder" ? choice.location : null;
  const machine = choice?.kind === "scratch" ? choice.machine : location?.machine;
  const [draft, setDraft] = useState<{ start: MachineId | undefined; needsFolder: boolean }>();
  function browse(start: MachineId | undefined, needsFolder: boolean) {
    setDraft({ start, needsFolder });
    sheet.open("folders");
  }
  function pick(value: Location) {
    if (props.takes === "choice") props.onChange?.({ kind: "folder", location: value });
    else props.onChange?.(value);
  }
  function quick(value: LocationChoice) {
    if (props.takes === "choice") return props.onChange?.(value);
    // LocationPage offers scratch even for a folder-only caller. Never pass it
    // a scratch value or silently substitute a home directory.
    if (value.kind === "folder") return props.onChange?.(value.location);
    browse(value.machine, true);
  }
  function press() {
    open?.({
      title: t("change"),
      page: (
        <>
          <Browse open={() => browse(machine, false)} />
          <LocationPage workspace={workspace} value={choice} preset={preset} onChange={quick} />
        </>
      ),
    });
  }
  const label = useLabel(props, location, machine);
  const description = look === "phrase" ? location?.folder : undefined;
  if (!props.onChange || !open) {
    return <span className={styles.label} title={description}>{label}</span>;
  }
  return (
    <>
      {look === "icon" ? (
        <IconButton hierarchy="tertiary" aria-label={t("change")} title={label} onClick={press}>
          <ComputerIcon />
        </IconButton>
      ) : (
        <Button
          hierarchy="tertiary"
          className={styles.trigger}
          data-location-trigger={look}
          aria-description={description}
          title={description ?? label}
          onClick={press}
        >
          {look === "pill" && <ComputerIcon />}
          <span className={styles.label}>{label}</span>
          {look === "row" ? <ChevronRightIcon /> : look !== "line" && <KeyboardArrowDownIcon />}
        </Button>
      )}
      {draft && sheet.isOpen("folders") && (
        <Browser
          {...draft}
          workspace={workspace}
          location={location}
          close={sheet.close}
          pick={(value) => {
            pick(value);
            sheet.close();
          }}
        />
      )}
    </>
  );
}

const homeRead = ["home"] as const;
function useLabel(props: LocationPickerProps, location: Location | null, at: MachineId | undefined) {
  const { t } = useMessages(messages);
  const text = useMessageText();
  const machines = useMachines(props.workspace);
  const devices = useThings(props.workspace, { kind: ThisDevice });
  const device = devices.kind === "ready" ? devices.rows[0]?.thing : undefined;
  const files = useHeld(
    Files,
    location ? { workspace: props.workspace, machine: location.machine } : undefined,
    homeRead,
  );
  const home = files.kind === "ready" ? files.held.data.home : undefined;
  if (!location && props.takes !== "choice" && props.empty) return text(props.empty);
  const folder = location
    ? home?.kind === "found"
      ? (fromHome(location.folder, home.home) ?? location.folder)
      : location.folder
    : props.takes === "choice"
      ? t("scratch")
      : "~";
  const local = !at || at === device;
  if (local && (props.look === "phrase" || props.look === "line")) return folder;
  const machine = local
    ? t("device")
    : (machines.kind === "ready" && machines.rows.find((m) => m.machine === at)?.name) || t("unavailable");
  return t("at", folder, machine);
}

export default defineFacet((_host, self) => {
  self.contribute(PluginTexts, pluginTexts);
  self.contribute(Translations, messages.translations);
  self.contribute(Components, [componentOf(LocationPicker, Picker, { replaces: true })]);
});
