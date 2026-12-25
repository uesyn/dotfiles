import { defineFacet } from "@earendil-works/pi-roam/v1";
import {
  AddIcon,
  plugin,
  useMessageText,
  useNarrowViewport,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo } from "react";
import { shortcuts } from "./plugin.ts";
import { settings } from "./settings.ts";
import { selectShortcuts } from "./shortcuts.ts";
import styles from "./shortcuts.module.css";

const web = plugin("local.view-shortcuts");
const messages = shortcuts.messages({ en: { title: "View shortcuts" } });
const title = messages.message("title");

export default defineFacet((_host, self) => {
  // Pi Roam 1.11 has no session toolbar slot. Both SessionCommands and
  // local.terminal-dock currently render commands as direct frame children.
  // This is not guaranteed by the commands API; tests/browser.mjs checks both.
  self.contribute(SessionParts, [
    sidePart({
      token: web.sidePart<undefined>("bar"),
      title,
      icon: AddIcon,
      opens: "open",
      component: () => null,
      commands: Shortcuts,
    }),
  ]);
});

function Shortcuts() {
  const parts = useRegistry(SessionParts);
  const side = useSessionSide();
  const narrow = useNarrowViewport();
  const visible = !narrow || settings.showOnMobile;
  const text = useMessageText();
  const buttons = useMemo(
    () => (parts && visible ? selectShortcuts(parts, settings.items, settings.defaultIcons) : []),
    [parts, visible],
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
        return (
          <button
            key={entry.part}
            type="button"
            title={label}
            aria-label={label}
            data-view-shortcut={entry.part}
            onClick={() => side.open({ part: entry.part })}
          >
            {settings.showIcons && <span aria-hidden="true">{icon ?? <entry.icon />}</span>}
            {settings.showLabels && label}
          </button>
        );
      })}
    </div>
  );
}
