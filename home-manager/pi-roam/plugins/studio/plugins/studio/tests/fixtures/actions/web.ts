import { defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { CodingRailActions, type RailAction } from "@earendil-works/pi-roam/v1/web/coding";

import type { ArchiveAction } from "../../../plugin.ts";

const archiveActions = plugin("uesyn.studio").registry<readonly ArchiveAction[], readonly ArchiveAction[]>(
  "archive-actions",
  { version: 1 },
);
const messages = plugin("test.actions").messages({ en: { inspect: "Inspect session" } });
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  const inspect: RailAction = {
    id: "test.actions.inspect",
    title: messages.message("inspect"),
    order: 60,
    appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === SessionWorkspace.name,
    async run(row) {
      document.body.dataset.inspected = row.workspace;
    },
  };
  self.contribute(CodingRailActions, [
    { id: "test.actions.live", title: inspect.title, order: 100, run: inspect.run },
    inspect,
  ]);
  self.contribute(archiveActions, [
    {
      id: "test.actions.archived",
      title: inspect.title,
      order: 60,
      appliesTo: (row) => row.kind === SessionWorkspace.name && row.archivedAt > 0,
      async run(row) {
        document.body.dataset.inspected = row.workspace;
      },
    },
  ]);
});
