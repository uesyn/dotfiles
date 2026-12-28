import { bool, idOf, nullable, num, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
  AppsIcon,
  BoltIcon,
  BuildIcon,
  CalendarMonthIcon,
  CallSplitIcon,
  ChatBubbleIcon,
  CodeIcon,
  CompressIcon,
  ComputerIcon,
  DescriptionIcon,
  DrawIcon,
  EditSquareIcon,
  FolderIcon,
  ForumIcon,
  GroupIcon,
  HistoryIcon,
  ImageIcon,
  InboxIcon,
  KeyIcon,
  LanIcon,
  LayersIcon,
  LockIcon,
  MemoryIcon,
  MenuBookIcon,
  MonitoringIcon,
  NeurologyIcon,
  PlugConnectIcon,
  PolicyIcon,
  PublicIcon,
  SearchIcon,
  SmartToyIcon,
  StepsIcon,
  TaskAltIcon,
  TerminalIcon,
  ViewAgendaIcon,
  ViewColumn2Icon,
  plugin,
  slotOf,
  useHost,
  useHeld,
  useThing,
  useThings,
} from "@earendil-works/pi-roam/v1/web";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MyPreferences, readPreferenceValue } from "@earendil-works/pi-roam/v1/preferences";
import { iconNames, PersonalSettings, type Personal, Defaults, type Preferences } from "./defaults.ts";
import type { Side } from "./lower.tsx";

const Choices = createContext<Personal>({});
export function usePersonal() {
  return useContext(Choices);
}
export function useBranches() {
  const defaults = useDefaults();
  return usePersonal().sessions?.showBranches ?? defaults.sessions?.showBranches ?? true;
}
const Context = createContext<Preferences | undefined>({});
export function useDefaultsReady() {
  return useContext(Context) !== undefined;
}
export function useDefaults() {
  return useContext(Context) ?? {};
}

export function StudioDefaults({ pi, children }: { pi: WorkspaceId; children: ReactNode }) {
  // usePreference returns its default during loading. Don't open inherited
  // center tabs before we know the person's overrides.
  const current = useHeld(MyPreferences, { key: PersonalSettings.name }, ["current"]);
  const personal =
    current.kind === "ready"
      ? readPreferenceValue(PersonalSettings, current.held.data.current)
      : PersonalSettings.default;
  const listed = useThings(pi, { kind: Defaults, from: "here" });
  const row = listed.kind === "ready" ? listed.rows[0] : undefined;
  const held = useThing(Defaults, pi, row && idOf(Defaults, row), ["preferences"]);
  // A broken store can leave its consumers loading indefinitely. Give layout defaults
  // a head start, then show the shell. Session actions are independent of the store.
  const loading =
    current.kind === "loading" || listed.kind === "loading" || (!!row && held.kind === "loading");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [loading]);
  const saved = held.kind === "ready" ? held.held.data.preferences : undefined;
  if (loading && !slow) return null;
  return (
    <Choices.Provider value={personal}>
      <Context.Provider value={current.kind === "ready" ? saved : undefined}>{children}</Context.Provider>
    </Choices.Provider>
  );
}

// Only device geometry stays local.
const web = plugin("uesyn.studio");
function size(name: string) {
  return web.pageSlot<number | null>(name, {
    initial: null,
    stored: { version: 1, schema: nullable(num()) },
  });
}
export const slots = {
  width: size("width"),
  collapsed: web.pageSlot<boolean | null>("collapsed", {
    initial: null,
    stored: { version: 1, schema: nullable(bool()) },
  }),
  lowerHeight: size("lower-height"),
};
export function useReset() {
  const host = useHost();
  return () => {
    slotOf(host, slots.width).remove();
    slotOf(host, slots.collapsed).remove();
    slotOf(host, slots.lowerHeight).remove();
  };
}
// Google Material Symbols (Apache-2.0), paths repackaged by Elanor.
// Studio wraps the unchanged paths in local React components because the
// public web kit doesn't export these ten. See NOTICE, LICENSE and provenance.json.
function symbol(path: string) {
  return function ActivityIcon() {
    return (
      <svg aria-hidden="true" width="20" height="20" viewBox="0 -960 960 960" fill="currentColor">
        <path d={path} />
      </svg>
    );
  };
}

export const glyphs = {
  "folder": FolderIcon,
  "branch": CallSplitIcon,
  "chat": ChatBubbleIcon,
  "columns": ViewColumn2Icon,
  "inbox": InboxIcon,
  "forum": ForumIcon,
  "notifications": symbol(
    "M192-216v-72h48v-240q0-87 53.5-153T432-763v-53q0-20 14-34t34-14q20 0 34 14t14 34v53q85 16 138.5 82T720-528v240h48v72H192Zm288-276Zm-.21 396Q450-96 429-117.15T408-168h144q0 30-21.21 51t-51 21ZM312-288h336v-240q0-70-49-119t-119-49q-70 0-119 49t-49 119v240Z",
  ),
  "search": SearchIcon,
  "apps": AppsIcon,
  "terminal": TerminalIcon,
  "code": CodeIcon,
  "difference": symbol(
    "M492-504h72v-72h72v-72h-72v-72h-72v72h-72v72h72v72Zm-72 144h216v-72H420v72ZM312-192q-29 0-50.5-21.5T240-264v-576q0-29 21.5-50.5T312-912h312l192 192v456q0 29-21.5 50.5T744-192H312Zm0-72h432v-426L594-840H312v576ZM168-48q-29 0-50.5-21.5T96-120v-552h72v552h432v72H168Zm144-216v-576 576Z",
  ),
  "merge": symbol(
    "m291-144-51-51 162-162q20-20 31-46t11-55v-220l-57 57-51-51 144-144 144 144-51 51-57-57v220q0 29 11 55t31 46l162 162-51 51-189-189-189 189Z",
  ),
  "policy": PolicyIcon,
  "edit-square": EditSquareIcon,
  "account-tree": symbol(
    "M624-144v-108H444v-384H336v108H96v-288h240v108h288v-108h240v288H624v-108H516v312h108v-108h240v288H624ZM168-744v144-144Zm528 384v144-144Zm0-384v144-144Zm0 144h96v-144h-96v144Zm0 384h96v-144h-96v144ZM168-600h96v-144h-96v144Z",
  ),
  "history": HistoryIcon,
  "smart-toy": SmartToyIcon,
  "group": GroupIcon,
  "lan": LanIcon,
  "task-alt": TaskAltIcon,
  "view-agenda": ViewAgendaIcon,
  "bolt": BoltIcon,
  "calendar-month": CalendarMonthIcon,
  "schedule": symbol(
    "m614-310 51-51-149-149v-210h-72v240l170 170ZM480-96q-79.38 0-149.19-30T208.5-208.5Q156-261 126-330.96t-30-149.5Q96-560 126-630q30-70 82.5-122t122.46-82q69.96-30 149.5-30t149.55 30.24q70 30.24 121.79 82.08 51.78 51.84 81.99 121.92Q864-559.68 864-480q0 79.38-30 149.19T752-208.5Q700-156 629.87-126T480-96Zm0-384Zm.48 312q129.47 0 220.5-91.5Q792-351 792-480.48q0-129.47-91.02-220.5Q609.95-792 480.48-792 351-792 259.5-700.98 168-609.95 168-480.48 168-351 259.5-259.5T480.48-168Z",
  ),
  "plug-connect": PlugConnectIcon,
  "build": BuildIcon,
  "neurology": NeurologyIcon,
  "compress": CompressIcon,
  "menu-book": MenuBookIcon,
  "description": DescriptionIcon,
  "draw": DrawIcon,
  "image": ImageIcon,
  "public": PublicIcon,
  "mic": symbol(
    "M480-384q-50 0-85-35t-35-85v-240q0-50 35-85t85-35q50 0 85 35t35 85v240q0 50-35 85t-85 35Zm0-240Zm-36 480v-99q-98.8-13.1-163.4-87.05Q216-404 216-504h72q0 79.68 56.23 135.84 56.22 56.16 136 56.16Q560-312 616-368.16q56-56.16 56-135.84h72q0 100-64.6 173.95Q614.8-256.1 516-243v99h-72Zm36-312q20.4 0 34.2-13.8Q528-483.6 528-504v-240q0-20.4-13.8-34.2Q500.4-792 480-792q-20.4 0-34.2 13.8Q432-764.4 432-744v240q0 20.4 13.8 34.2Q459.6-456 480-456Z",
  ),
  "palette": symbol(
    "M480-96q-79 0-149-30t-122.5-82.5Q156-261 126-331T96-480q0-80 30.5-149.5t84-122Q264-804 335.5-834T488-864q78 0 146.5 27T754-763q51 47 80.5 110T864-518q0 96-67 163t-163 67h-68q-8 0-14 5t-6 13q0 15 15 25t15 53q0 37-27 66.5T480-96Zm0-384Zm-216 36q25 0 42.5-17.5T324-504q0-25-17.5-42.5T264-564q-25 0-42.5 17.5T204-504q0 25 17.5 42.5T264-444Zm120-144q25 0 42.5-17.5T444-648q0-25-17.5-42.5T384-708q-25 0-42.5 17.5T324-648q0 25 17.5 42.5T384-588Zm192 0q25 0 42.5-17.5T636-648q0-25-17.5-42.5T576-708q-25 0-42.5 17.5T516-648q0 25 17.5 42.5T576-588Zm120 144q25 0 42.5-17.5T756-504q0-25-17.5-42.5T696-564q-25 0-42.5 17.5T636-504q0 25 17.5 42.5T696-444ZM480-168q11 0 17.5-8.5T504-192q0-16-15-28t-15-50q0-38 26.5-64t64.5-26h69q66 0 112-46t46-112q0-115-88.5-194.5T488-792q-134 0-227 91t-93 221q0 130 91 221t221 91Z",
  ),
  "sports-esports": symbol(
    "M188-240q-44 0-71.5-33.5T97-350l57-297q8-42 40.85-69.5T272-744h416q44.3 0 77.15 27.5Q798-689 806-646l57 297q8 43-20 76t-72 33q-16 0-31-4.5T714-260l-95-76H341l-95 76q-11 11-26.5 15.5T188-240Zm13-76 114-92h330l114 92q1 1 12 5 10 0 16.5-7.5T792-336l-57-297q-3-17-16.5-28T688-672H272q-17 0-30.5 11T225-633l-57 297q-2 10 4 17.5t15 7.5q3 0 14-5Zm458.79-140q15.21 0 25.71-10.29t10.5-25.5q0-15.21-10.29-25.71t-25.5-10.5q-15.21 0-25.71 10.29t-10.5 25.5q0 15.21 10.29 25.71t25.5 10.5Zm-72-96q15.21 0 25.71-10.29t10.5-25.5q0-15.21-10.29-25.71t-25.5-10.5q-15.21 0-25.71 10.29t-10.5 25.5q0 15.21 10.29 25.71t25.5 10.5ZM336-456h48v-60h60v-48h-60v-60h-48v60h-60v48h60v60Zm145-24Z",
  ),
  "computer": ComputerIcon,
  "layers": LayersIcon,
  "key": KeyIcon,
  "lock": LockIcon,
  "monitoring": MonitoringIcon,
  "speed": symbol(
    "M429-358q23 22 57 20.5t50-25.5l208-309-309.16 208.26Q410-447 408-413.5t21 55.5Zm52-410q60 0 108 15.5t87 38.5l-69 45q-28-13-58.5-20t-67.5-7q-130.09 0-221.55 93.5Q168-509 168-384q0 38 5.5 62.5T191-264h577q13-33 18.5-60.5T792-384q0-42-11.5-84T747-545l43-65q35 48 54.5 106T864-386q0 51-8.5 89T828-227q-10 17-25.5 26t-34.5 9H192q-19 0-34.5-9T132-227q-19-32-27.5-70T96-386q0-79.72 30.5-149.36Q157-605 209-656.5T331.44-738q70.44-30 149.56-30Zm-1 279Z",
  ),
  "payments": symbol(
    "M552-432q-50 0-85-35t-35-85q0-50 35-85t85-35q50 0 85 35t35 85q0 50-35 85t-85 35Zm-288 96q-29.7 0-50.85-21.17Q192-378.33 192-408.06v-288.22Q192-726 213.15-747T264-768h576q29.7 0 50.85 21.17Q912-725.67 912-695.94v288.22Q912-378 890.85-357T840-336H264Zm72-72h432q0-30 21.15-51.12 21.15-21.11 50.85-21.11V-624q-29.7 0-50.85-21.15Q768-666.3 768-696H336q0 30-21.15 51.12-21.15 21.11-50.85 21.11V-480q29.7 0 50.85 21.15Q336-437.7 336-408Zm456 216H120q-29.7 0-50.85-21.15Q48-234.3 48-264v-408h72v408h672v72ZM264-408v-288 288Z",
  ),
  "memory": MemoryIcon,
  "steps": StepsIcon,
} satisfies Record<(typeof iconNames)[number], Side["icon"]>;
export function useIcons() {
  const { icons } = useDefaults();
  const local = usePersonal().icons;
  function choice(part: string) {
    return local?.[part] ?? "";
  }
  function decorate(p: Side): Side {
    const custom = choice(p.part) || icons?.[p.part];
    if (custom === "native") return p;
    const icon = custom && Object.hasOwn(glyphs, custom) ? glyphs[custom] : p.icon;
    return icon === p.icon ? p : { ...p, icon };
  }
  return { choice, decorate, defaults: icons };
}
