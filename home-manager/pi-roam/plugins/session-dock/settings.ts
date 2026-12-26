import config from "./settings.json" with { type: "json" };
import type { Settings } from "./shortcuts.ts";

export const settings: Settings & { enable: boolean } = config.shortcuts;
export const { right, bottom } = config;
