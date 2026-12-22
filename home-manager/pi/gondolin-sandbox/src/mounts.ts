import path from "node:path";
import { assertMountablePath, type MountConfig, type MountPolicy, type SandboxConfig } from "./config.ts";

export type ResolvedMount = MountConfig;

export function isPathWithin(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function findContainingMount(mounts: ResolvedMount[], candidate: string): ResolvedMount | null {
  let best: ResolvedMount | null = null;
  for (const mount of mounts) {
    if (!isPathWithin(mount.path, candidate)) continue;
    if (!best || mount.path.length > best.path.length) best = mount;
  }
  return best;
}

export function isCwdCovered(mounts: ResolvedMount[], cwd: string): boolean {
  return findContainingMount(mounts, path.resolve(cwd)) !== null;
}

export function resolveMountsForStart(config: SandboxConfig, cwd: string): ResolvedMount[] {
  const normalizedCwd = path.resolve(cwd);
  const mounts = config.mounts.map((mount) => ({ ...mount, hide: [...mount.hide] }));
  if (findContainingMount(mounts, normalizedCwd) === null) {
    assertMountablePath(normalizedCwd, "workspace cwd");
    const policy: MountPolicy = {
      readonly: config.workspace.readonly,
      hide: [...config.workspace.hide],
      hideWriteMode: config.workspace.hideWriteMode,
    };
    mounts.push({ path: normalizedCwd, ...policy });
  }
  return mounts;
}

export function mountPaths(mounts: ResolvedMount[]): string[] {
  return mounts.map((mount) => mount.path);
}
