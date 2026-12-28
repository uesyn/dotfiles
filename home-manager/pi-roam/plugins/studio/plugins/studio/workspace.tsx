import { Button } from "@earendil-works/elanor-react";
import { type SessionId } from "@earendil-works/pi-roam/v1";
import {
  plugin,
  usePageSlot,
  useMessages,
  useHeld,
  useAction,
  CallSplitIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useTitleRow } from "@earendil-works/pi-roam/v1/web/chrome";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { Vcs } from "@earendil-works/pi-roam/v1/vcs";
import { useState, useLayoutEffect, useRef, useEffect } from "react";
import { messages } from "./messages.ts";
import styles from "./layout.module.css";
import { slots, useBranches, useDefaults } from "./preferences.tsx";
export function useShell() {
  const row = useTitleRow();
  const shell = useRef<HTMLDivElement>(null);
  const [personal, setWidth] = usePageSlot(slots.width);
  const { sidebar } = useDefaults();
  const width = personal || sidebar?.width;
  const start = useRef<{ x: number; size: number } | null>(null);
  const [draft, resize] = useState<number>();
  const [bounds, set] = useState({ max: 420, inset: -1 });
  useLayoutEffect(() => {
    const box = shell.current;
    if (!box) return;
    function measure() {
      const { left, right, width } = box!.getBoundingClientRect();
      const max = Math.max(192, Math.min(520, Math.floor(width * 0.43)));
      const span = row?.free().find((s) => s.left <= left + 1 && s.right >= left + max + 300);
      const inset = span ? Math.ceil(Math.max(0, right - span.right)) : -1;
      set((old) => (old.max === max && old.inset === inset ? old : { max, inset }));
    }
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const stop = row?.watch(measure);
    measure();
    return () => {
      stop?.();
      observer.disconnect();
    };
  }, [row]);
  const clamp = (v: number) => Math.round(Math.max(192, Math.min(bounds.max, v)));
  const size = draft ?? (width ? clamp(width) : clamp(Math.min(300, bounds.max * 0.52)));
  const { t } = useMessages(messages);
  const grip = (
    <div
      role="separator"
      aria-label={t("sessions")}
      aria-orientation="vertical"
      tabIndex={0}
      aria-valuemin={192}
      aria-valuemax={bounds.max}
      aria-valuenow={size}
      className={styles.grip}
      onDoubleClick={() => setWidth(null)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          setWidth(clamp(size + (e.key === "ArrowRight" ? 16 : -16)));
        } else if (e.key === "Home") setWidth(null);
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        start.current = { x: e.clientX, size };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current && e.currentTarget.hasPointerCapture(e.pointerId))
          resize(clamp(start.current.size + e.clientX - start.current.x));
      }}
      onPointerUp={(e) => {
        if (start.current && e.currentTarget.hasPointerCapture(e.pointerId))
          setWidth(clamp(start.current.size + e.clientX - start.current.x));
      }}
      onLostPointerCapture={() => {
        start.current = null;
        resize(undefined);
      }}
    />
  );
  return { shell, grip, size, inset: bounds.inset, shared: !!row };
}

// Only read a repository for the current session, never poll every rail row.
const web = plugin("uesyn.studio");
// Last seen in this page, not a persistent record of private branch names.
// null means detached HEAD. Resolve its label in the current language, even for inactive sessions.
const snapshot = web.pageSlot<string | null>("branch", { initial: "" });

export function BranchLabel({ session }: { session: SessionId }) {
  const [saved] = usePageSlot(snapshot, session);
  const { t } = useMessages(messages);
  const branch = saved ?? t("detached");
  const enabled = useBranches();
  return enabled && branch ? (
    <small className={styles.branch} title={branch}>
      <CallSplitIcon />
      <bdi>{branch}</bdi>
    </small>
  ) : null;
}
const none = [] as const;
export function Repository({ session }: { session: SessionId }) {
  const [branch, report] = usePageSlot(snapshot, session);
  const where = useConversationLocation(session, undefined);
  const at = where.kind === "ready" ? where.chosen : null;
  const held = useHeld(Vcs, at ? { session } : undefined, none);
  const api = held.kind === "ready" ? held.held.plain : undefined;
  const { overlap } = useAction();
  const { t } = useMessages(messages);
  const [refresh, reload] = useState(0);
  const machine = at?.machine,
    folder = at?.folder;
  useEffect(() => {
    report("");
    if (!api || !machine || !folder) return;
    let live = true;
    void overlap((ctx) => api.stack({ at: { machine, folder } }, ctx)).then((result) => {
      if (live && result.kind === "done" && result.value.kind === "repository")
        report(result.value.stack.branch || null);
    });
    return () => {
      live = false;
    };
  }, [machine, folder, api, refresh, report, overlap]);

  return folder ? (
    <Button
      hierarchy="tertiary"
      density="compact"
      title={t("refreshFolder", folder)}
      aria-label={t("refresh")}
      onClick={() => reload((n) => n + 1)}
    >
      <CallSplitIcon />
      <bdi>{(branch ?? t("detached")) || folder.split(/[\\/]/).at(-1) || folder}</bdi>
    </Button>
  ) : null;
}
