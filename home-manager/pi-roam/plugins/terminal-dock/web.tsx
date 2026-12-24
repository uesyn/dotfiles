import { bool, defineFacet, num } from "@earendil-works/pi-roam/v1";
import { Components, componentOf, plugin, TerminalIcon, useNarrowViewport, usePageSlot, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { TerminalsPane } from "@earendil-works/pi-roam/v1/web/terminals";
import { SessionCommands, type SessionCommandsProps, SessionParts, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useRef, useState } from "react";
import styles from "./dock.module.css";

const web = plugin("local.terminal-dock");
const Height = web.pageSlot<number>("height", { initial: 32, stored: { version: 1, schema: num() } });
const Folded = web.pageSlot<boolean>("folded", { initial: true, stored: { version: 1, schema: bool() } });
const Selection = web.pageSlot<readonly string[]>("selection", { initial: [] });
const clamp = (n: number) => Math.max(16, Math.min(70, Math.round(n)));

export default defineFacet((_host, self) => {
  self.contribute(Components, [componentOf(SessionCommands, FrameTools, { replaces: true })]);
});

// Coding mounts SessionCommands inside the session frame, outside the pane grid.
// Forward every registered command, including those from other plugins.
function FrameTools(props: SessionCommandsProps) {
  const side = useSessionSide();
  const parts = useRegistry(SessionParts);
  const narrow = useNarrowViewport();
  if (!side || !parts) return null;
  const terminal = parts.find(p => p.slot === "side" && p.part === TerminalsPane.part);
  return <>
    {parts.map(p => p.slot === "side" && p.commands ?
      <p.commands key={p.part} {...props} side={side} /> : null)}
    {!narrow && terminal?.slot === "side" && <Dock key={props.session} {...props} />}
  </>;
}

function Dock({ session, conversation }: SessionCommandsProps) {
  const parts = useRegistry(SessionParts);
  const entry = parts?.find(p => p.slot === "side" && p.part === TerminalsPane.part);
  const [piece, select] = usePageSlot(Selection, session);
  const [height, save] = usePageSlot(Height);
  const [folded, fold] = usePageSlot(Folded, session);
  const [preview, resize] = useState<number>();
  const drag = useRef<{ id: number; bottom: number; scale: number } | null>(null);
  const size = clamp(preview ?? height);
  if (entry?.slot !== "side") return null;
  return <section className={styles.dock} aria-label="Terminal" style={{flexBasis: folded ? 26 : `${size}%`}}>
    <div className={styles.bar}>
      <button type="button" aria-expanded={!folded} onClick={() => fold(!folded)}>
        <span aria-hidden>{folded ? "▸" : "▾"}</span>
        <TerminalIcon aria-hidden />
        Terminal
      </button>
      {!folded && <div className={styles.grip} role="separator" tabIndex={0} aria-label="Terminal height"
        aria-orientation="horizontal" aria-valuemin={16} aria-valuemax={70} aria-valuenow={size}
        onDoubleClick={() => save(32)}
        onKeyDown={e => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault(); save(clamp(size + (e.key === "ArrowUp" ? 3 : -3)));
        }}
        onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return;
          const frame = e.currentTarget.closest("[data-coding-session]")?.getBoundingClientRect();
          if (!frame?.height) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, bottom: frame.bottom, scale: 100 / frame.height };
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (d?.id === e.pointerId) resize(clamp((d.bottom - e.clientY) * d.scale));
        }}
        onPointerUp={e => {
          if (drag.current?.id === e.pointerId && preview !== undefined) save(preview);
        }}
        onLostPointerCapture={() => { drag.current = null; resize(undefined); }}
      />}
    </div>
    <div className={styles.content} hidden={folded}>
      <entry.component session={session} conversation={conversation} piece={piece} onPiece={select} />
    </div>
  </section>;
}
