import { plugin } from "@earendil-works/pi-roam/v1";

export const explorer = plugin("local.explorer");
export const messages = explorer.messages({ en: { title: "Explorer" } });
