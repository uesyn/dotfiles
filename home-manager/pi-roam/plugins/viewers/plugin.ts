import { plugin } from "@earendil-works/pi-roam/v1";

export const viewers = plugin("local.viewers");
export const messages = viewers.messages({ en: { title: "Viewers" } });
