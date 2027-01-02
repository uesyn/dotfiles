import { defineFacet, plugin, Translations } from "@earendil-works/pi-roam/v1";
import { FolderIcon, plugin as web } from "@earendil-works/pi-roam/v1/web";
import { FilesPane } from "@earendil-works/pi-roam/v1/web/files";
import { SessionParts, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";

const messages = plugin("test.floating").messages({ en: { title: "Open Files" } });
function Launcher() {
  const side = useSessionSide();
  return (
    <>
      <button data-launch-background="" onClick={() => side?.open(FilesPane, undefined, { focus: false })}>
        Open in background
      </button>
      <button data-launch-files="" onClick={() => side?.open(FilesPane)}>
        Reveal Files
      </button>
    </>
  );
}
export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  self.contribute(SessionParts, [
    sidePart({
      token: web("test.floating").sidePart<undefined>("launcher"),
      title: messages.message("title"),
      icon: FolderIcon,
      component: Launcher,
    }),
  ]);
});
