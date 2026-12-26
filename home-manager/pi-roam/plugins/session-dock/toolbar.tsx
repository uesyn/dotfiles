import { useMessageText, useNarrowViewport, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { dock } from "./plugin.ts";
import type { Config } from "./settings.ts";
import { selectShortcuts } from "./shortcuts.ts";
import styles from "./shortcuts.module.css";

const title = dock.messages({ en: { title: "View shortcuts" } }).message("title");

export function Toolbar({
  docks,
  settings,
}: {
  settings: Config;
  docks: readonly { part: string; active: boolean; toggle: () => void }[];
}) {
  const parts = useRegistry(SessionParts);
  const side = useSessionSide();
  const narrow = useNarrowViewport();
  const visible = !narrow || settings.showOnMobile;
  const text = useMessageText();
  const buttons = useMemo(
    () => (parts && visible ? selectShortcuts(parts, settings.shortcutItems, settings.defaultIcons) : []),
    [parts, visible, settings],
  );
  if (!side || !buttons.length) return null;
  return (
    <div
      className={styles.bar}
      role="group"
      aria-label={text(title)}
      data-view-shortcuts=""
      data-mobile={narrow || undefined}
    >
      {buttons.map(({ entry, icon }) => {
        if (entry.slot !== "side") return null;
        const label = text(entry.title);
        const panel = docks.find((d) => d.part === entry.part);
        return (
          <button
            key={entry.part}
            type="button"
            title={label}
            aria-label={label}
            data-view-shortcut={entry.part}
            aria-pressed={panel?.active}
            onClick={() => (panel ? panel.toggle() : side.open({ part: entry.part }))}
          >
            {settings.showIcons && <span aria-hidden="true">{icon ?? <entry.icon />}</span>}
            {(settings.showLabels || !settings.showIcons) && label}
          </button>
        );
      })}
    </div>
  );
}
