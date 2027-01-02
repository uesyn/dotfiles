import { defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { plugin as web } from "@earendil-works/pi-roam/v1/web";
import { useConversationLocation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, useSessionSide, type SessionPartProps } from "@earendil-works/pi-roam/v1/web/transcript";

const viewer = web("uesyn.viewers").sidePart("resource");
function Links({ session, conversation }: SessionPartProps) {
  const side = useSessionSide();
  const where = useConversationLocation(session, conversation);
  if (where.kind !== "ready" || !where.chosen) return null;
  const { machine, folder } = where.chosen;
  return ["alpha.txt", "beta.txt", "gamma.txt"].map((name) => (
    <button key={name} data-preview={name} onClick={() =>
      side?.open(viewer, { kind: "file", machine, path: `${folder}/${name}` }, { pending: true })
    }>{name[0]}</button>
  ));
}
export default defineFacet((_host, self) => {
  self.contribute(SessionParts, [{ slot: "header", part: plugin("test.previews").id("links"), component: Links }]);
});
