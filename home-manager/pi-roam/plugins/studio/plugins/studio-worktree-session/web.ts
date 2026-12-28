import { defineFacet, plugin, Translations, type MessageData } from "@earendil-works/pi-roam/v1";

// Studio's v2 wire contract. The adapter needs neither plugin's source or runtime exports.
type Provider = {
  readonly id: string;
  readonly title: MessageData;
  readonly create?: string;
  readonly delete?: string;
};
const providers = plugin("local.studio").registry<readonly Provider[], readonly Provider[]>(
  "session-providers",
  { version: 2 },
);
const adapter = plugin("local.studio-worktree-session");
const messages = adapter.messages({ en: { title: "Worktree Session" } });

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(providers, [
    {
      id: adapter.id("provider"),
      title: messages.message("title"),
      create: "local.worktree-session.new-session",
      delete: "local.worktree-session.delete-session",
    },
  ]);
});
