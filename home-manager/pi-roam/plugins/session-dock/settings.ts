import {
  admin,
  arr,
  bool,
  editor,
  int,
  map,
  method,
  nul,
  obj,
  opt,
  str,
  union,
  viewer,
  type Static,
} from "@earendil-works/pi-roam/v1";
import { dock } from "./plugin.ts";

const part = str({ min: 1 });
const icon = union([part, nul()]);
const tabs = arr(part);
const items = union([arr(obj({ part, icon: opt(icon) })), nul()]);
const icons = map(icon);
const width = int({ min: 25, max: 65 });
const height = int({ min: 16, max: 70 });
export const fields = {
  rightEnabled: bool(),
  bottomEnabled: bool(),
  rightItems: tabs,
  bottomItems: tabs,
  rightWidth: width,
  bottomHeight: height,
  shortcutsEnabled: bool(),
  shortcutItems: items,
  showIcons: bool(),
  showLabels: bool(),
  showOnMobile: bool(),
  defaultIcons: icons,
};
export const Config = obj(fields);
export type Config = Static<typeof Config>;
export const Patch = obj({
  rightEnabled: opt(bool()),
  bottomEnabled: opt(bool()),
  rightItems: opt(tabs),
  bottomItems: opt(tabs),
  rightWidth: opt(width),
  bottomHeight: opt(height),
  shortcutsEnabled: opt(bool()),
  shortcutItems: opt(items),
  showIcons: opt(bool()),
  showLabels: opt(bool()),
  showOnMobile: opt(bool()),
  defaultIcons: opt(icons),
});
// Standalone fallback: no assumptions about which other plugins are installed.
export const initial: Config = {
  rightEnabled: true,
  bottomEnabled: true,
  rightItems: [],
  bottomItems: [],
  rightWidth: 40,
  bottomHeight: 30,
  shortcutsEnabled: true,
  shortcutItems: null,
  showIcons: true,
  showLabels: false,
  showOnMobile: true,
  defaultIcons: {},
};
export const messages = dock.messages({
  en: {
    title: "Session Dock",
    read: "Read dock settings",
    edit: "Change dock settings",
    hidden: "Session Dock is hidden here",
  },
});
export const DockSettings = dock.thing("settings", {
  version: 1,
  make: { atLeast: { people: editor, agents: admin } },
  override: true,
  state: { config: Config },
  methods: { change: method(Patch, nul()) },
  ticks: {
    read: { label: messages.message("read"), gives: ["config"], atLeast: viewer },
    edit: {
      label: messages.message("edit"),
      gives: ["read", "change"],
      atLeast: { people: editor, agents: admin },
    },
  },
  input: Config,
  seed: { name: "Session Dock", input: initial },
});
