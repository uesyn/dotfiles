import { gondolinPlugin } from "./plugin.ts";

export const messages = gondolinPlugin.messages({
	en: {
		kindTitle: "Gondolin machine",
		tickEdit: "Edit settings",
		ownerOnly: "Only a Pi owner can manage Gondolin machines.",
	},
	de: {
		kindTitle: "Gondolin-Maschine",
		tickEdit: "Einstellungen bearbeiten",
		ownerOnly: "Nur Pi-Eigentümer können Gondolin-Maschinen verwalten.",
	},
});
