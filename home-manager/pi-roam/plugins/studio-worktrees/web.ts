import { defineFacet, plugin, Translations, type MessageData } from "@earendil-works/pi-roam/v1";

// Studio's v1 wire contract. The adapter needs neither plugin's source or runtime exports.
type Provider = {
  readonly id: string;
  readonly title: MessageData;
  readonly create?: readonly string[];
  readonly delete?: string;
};
const providers = plugin("local.studio").registry<readonly Provider[], readonly Provider[]>(
  "session-providers",
  { version: 1 },
);
const adapter = plugin("local.studio-worktrees");
const messages = adapter.messages({ en: { title: "Worktrees" } });

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(providers, [
    {
      id: adapter.id("provider"),
      title: messages.message("title"),
      create: ["local.worktrees.new-session", "local.worktrees.open"],
      delete: "local.worktrees.delete-session",
    },
  ]);
});
