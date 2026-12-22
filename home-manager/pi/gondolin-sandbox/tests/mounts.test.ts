import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseConfig } from "../src/config.ts";
import { findContainingMount, isCwdCovered, resolveMountsForStart } from "../src/mounts.ts";

const homeDir = join(tmpdir(), "pi-gondolin-mount-home");
const workspace = join(homeDir, "src", "project");

test("workspace cwd is mounted at the same absolute path when no explicit mount covers it", () => {
  const config = parseConfig({
    workspace: { readonly: true, hide: [".env"], hideWriteMode: "tmpfs" },
  }, { homeDir });
  const mounts = resolveMountsForStart(config, workspace);
  assert.deepEqual(mounts, [
    { path: workspace, readonly: true, hide: [".env"], hideWriteMode: "tmpfs" },
  ]);
});

test("an explicit mount covering the cwd is reused without a duplicate workspace mount", () => {
  const config = parseConfig({ mounts: ["~/src"] }, { homeDir });
  const mounts = resolveMountsForStart(config, workspace);
  assert.deepEqual(mounts.map((mount) => mount.path), [join(homeDir, "src")]);
  assert.equal(isCwdCovered(mounts, join(homeDir, "src", "other")), true);
  assert.equal(isCwdCovered(mounts, join(homeDir, "src2")), false);
});

test("nested mounts resolve to the longest matching mount", () => {
  const config = parseConfig({ mounts: ["~/src", "~/src/project"] }, { homeDir });
  const mounts = resolveMountsForStart(config, workspace);
  assert.equal(findContainingMount(mounts, workspace)?.path, workspace);
  assert.equal(findContainingMount(mounts, join(homeDir, "src", "other"))?.path, join(homeDir, "src"));
  assert.equal(findContainingMount(mounts, join(homeDir, "src2")), null);
});
