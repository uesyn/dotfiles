import { plugin } from "@earendil-works/pi-roam/v1";

export const changes = plugin("local.changes");
export const messages = changes.messages({ en: { title: "Review changes" } });
