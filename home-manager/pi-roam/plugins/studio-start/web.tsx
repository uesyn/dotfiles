// Installed only on the managed Pi. DefaultApp is an owner preference, not a
// pi.json kind. Use the same capability as Preferences, never the things store.
import { DefaultApp, defineFacet, plugin } from "@earendil-works/pi-roam/v1";
import { Apps, pageHold, useAction, useHeld, useMe, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef } from "react";

const studio = plugin("local.studio").app("app");
const fields = ["app"] as const;

function StartApp() {
  const me = useMe();
  const apps = useRegistry(Apps);
  const current = useHeld(DefaultApp, me?.kind === "person" && me.owner ? {} : undefined, fields);
  const { run } = useAction();
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || current.kind !== "ready" || !apps?.byId.has(studio)) return;
    const setter = current.held.can.set;
    if (!setter) return;
    // Check only once per page, not in reaction to live edits in Preferences.
    applied.current = true;
    if (current.held.data.app !== studio) void run((ctx) => setter.setApp({ app: studio }, ctx));
  }, [apps, current, run]);
  return null;
}

export default defineFacet((_host, self) => pageHold(self, StartApp));
