import { plugin } from "@earendil-works/pi-roam/v1";

export const changes = plugin("uesyn.changes");
export const messages = changes.messages({ en: { title: "Review changes" } });
