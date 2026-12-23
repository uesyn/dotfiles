import { containerPlugin } from "./plugin.ts";

export const messages = containerPlugin.messages({
	en: { kindTitle: "Container machine", tickEdit: "Edit settings" },
	de: { kindTitle: "Container-Maschine", tickEdit: "Einstellungen bearbeiten" },
});
