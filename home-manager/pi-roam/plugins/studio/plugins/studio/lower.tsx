import { Button } from "@earendil-works/elanor-react";
import { slots, useDefaults } from "./preferences.tsx";
import { CommandScope, ExpandMoreIcon, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import type { SessionPart, SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useId, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./layout.module.css";

export type Side = Extract<SessionPart, { slot: "side" }>;

const clamp = (n: number) => Math.max(20, Math.min(80, Math.round(n)));

// A single registered side view, not another SessionFrame. Its local route
// belongs to this instance; file opens still use the frame's SessionSide.
export function LowerPane({
  entry,
  title,
  shown,
  collapsed,
  toggle,
  piece,
  onPiece,
  session,
  conversation,
}: SessionPartProps & {
  entry: Side;
  title: string;
  piece: readonly string[];
  onPiece: (piece: readonly string[]) => void;
  shown: boolean;
  collapsed: boolean;
  toggle: () => void;
}) {
  const { t } = useMessages(messages);
  const { share, grip } = useShare(t("resizeLower"));
  const id = useId();
  return (
    <section
      className={styles.lower}
      data-studio-lower={entry.part}
      aria-label={title}
      style={{ flexBasis: collapsed ? "auto" : `${share}%` }}
    >
      {!collapsed && grip}
      <Button
        hierarchy="tertiary"
        className={styles.lowerTitle}
        aria-expanded={!collapsed}
        aria-controls={id}
        onClick={toggle}
      >
        <ExpandMoreIcon />
        <entry.icon />
        <span className={styles.label}>{title}</span>
      </Button>
      <div id={id} className={styles.lowerBody} data-studio-lower-body="" hidden={collapsed}>
        <PaneShown value={shown && !collapsed}>
          {(entry.keepMounted || (shown && !collapsed)) && (
            <CommandScope>
              <div className={styles.hosted}>
                <entry.component
                  session={session}
                  conversation={conversation}
                  piece={piece}
                  onPiece={onPiece}
                />
              </div>
            </CommandScope>
          )}
        </PaneShown>
      </div>
    </section>
  );
}

function useShare(label: string) {
  const [saved, save] = usePageSlot(slots.lowerHeight);
  const { sidebar } = useDefaults();
  const [draft, resize] = useState<number>();
  const share = clamp(draft ?? saved ?? sidebar?.lowerHeight ?? 44);
  const grip = (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      className={styles.horizontalGrip}
      tabIndex={0}
      aria-valuemin={20}
      aria-valuemax={80}
      aria-valuenow={100 - share}
      onDoubleClick={() => save(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowUp") save(clamp(share + 4));
        else if (e.key === "ArrowDown") save(clamp(share - 4));
        else if (e.key === "Home") save(null);
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (e.button === 0 && e.isPrimary) e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const bounds = e.currentTarget.parentElement
          ?.closest("[data-studio-sidebar]")
          ?.getBoundingClientRect();
        if (bounds?.height) resize(clamp((100 * (bounds.bottom - e.clientY)) / bounds.height));
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) save(share);
      }}
      onLostPointerCapture={() => resize(undefined)}
    />
  );
  return { share, grip };
}
