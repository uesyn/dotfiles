import { IconButton } from "@earendil-works/elanor-react";
import { ExpandMoreIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { Edge } from "./placement.ts";
import styles from "./handles.module.css";

export function FoldHandle({ edge, expanded, x, y, onToggle }: {
  edge: Edge | "left";
  expanded: boolean;
  x: number;
  y: number;
  onToggle: () => void;
}) {
  const { t } = useMessages(messages);
  const label = t(edge === "left" ? "toggle" : edge);
  return (
    <div className={styles.handle} style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>
      <IconButton
        data-studio-edge={edge}
        aria-label={label}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <ExpandMoreIcon />
      </IconButton>
    </div>
  );
}
