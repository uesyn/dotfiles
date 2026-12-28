// The plugin loader must resolve Pi's API from the host, not from a nested
// development node_modules. Stage the same flat sources as the installed plugin.
import { after } from "node:test";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";

const root = resolve(import.meta.dirname, "../..");
export function stagePlugin(root) {
  const staged = mkdtempSync(resolve(tmpdir(), "studio-plugin-"));
  after(() => rmSync(staged, { recursive: true, force: true }));
  for (const file of readdirSync(root)) {
    if (/\.(tsx?|css)$/.test(file) || ["plugin.json", "package.json", "README.md"].includes(file))
      copyFileSync(resolve(root, file), resolve(staged, file));
  }
  return staged;
}
export const studioRoot = BROWSER_SKIP ? root : stagePlugin(root);
