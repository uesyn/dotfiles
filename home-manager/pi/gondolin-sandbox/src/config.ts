import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type MountPolicy = {
  readonly: boolean;
  hide: string[];
  hideWriteMode: "deny" | "tmpfs";
};

export type MountConfig = MountPolicy & {
  path: string;
};

export type SandboxConfig = {
  version: 1;
  vm: {
    memory: string;
    cpus: number;
    image: string | null;
    vmm: "auto" | "qemu" | "krun";
    qemuPath: string | null;
    krunRunnerPath: string | null;
    rootfs: {
      mode: "cow" | "memory" | "readonly" | null;
      size: string | number | null;
    };
    startTimeoutMs: number;
    maxQueuedExecs: number | null;
    debug: boolean | string[];
    mitmCertDir: string | null;
  };
  workspace: MountPolicy;
  mounts: MountConfig[];
  environment: {
    pass: string[];
    set: Record<string, string>;
  };
  network: {
    enabled: boolean;
    http: {
      allowedHosts: string[];
      allowedInternalHosts: string[];
      blockInternalRanges: boolean;
      allowWebSockets: boolean;
      maxHttpBodyBytes: number | null;
      maxHttpResponseBodyBytes: number | null;
      replaceSecretsInQuery: boolean;
      secretPlaceholderMode: "shared" | "unique";
      secretMarkerEnv: string | null;
      policyFile: string | null;
    };
    dns: {
      mode: "synthetic" | "trusted" | "open" | null;
      trustedServers: string[];
      syntheticIPv4: string | null;
      syntheticIPv6: string | null;
      syntheticTtlSeconds: number | null;
      syntheticHostMapping: "single" | "per-host" | null;
    };
    tcp: {
      hosts: Record<string, string>;
    };
    secrets: Record<string, SecretConfig>;
  };
  ssh: {
    access: {
      enabled: boolean;
      user: string;
      listenHost: string;
      listenPort: number;
    };
    egress: {
      enabled: boolean;
      allowedHosts: string[];
      agentEnv: string | null;
      knownHostsFile: string | null;
      credentials: Record<string, SshCredentialConfig>;
      execPolicy: {
        mode: "default" | "deny" | "allow" | "git";
        repositories: string[];
        allowPush: boolean;
      };
    };
  };
  remote: {
    enabled: boolean;
    command: string[];
  };
  ingress: {
    enabled: boolean;
    listenHost: string;
    listenPort: number;
    allowWebSockets: boolean;
    routes: Array<{
      prefix: string;
      port: number;
      stripPrefix: boolean;
    }>;
  };
};

export type SecretConfig = {
  fromEnv: string;
  hosts: string[];
  placeholder: string | null;
};

export type SshCredentialConfig = {
  username: string | null;
  privateKeyFile: string;
  passphraseEnv: string | null;
};

export type ParseContext = {
  homeDir: string;
};

export class ConfigError extends Error {
  readonly code = "CONFIG_ERROR";

  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const DEBUG_FLAGS = new Set(["net", "exec", "vfs", "protocol", "timing"]);
const RESERVED_MOUNT_PATHS = ["/proc", "/sys", "/dev", "/run", "/etc"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(where: string, message: string): never {
  throw new ConfigError(`${where}: ${message}`);
}

function expectRecord(value: unknown, where: string): Record<string, unknown> {
  if (!isRecord(value)) fail(where, "expected an object");
  return value;
}

function checkKeys(value: Record<string, unknown>, allowed: string[], where: string): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) fail(`${where}.${key}`, "unknown setting");
  }
}

function stringValue(value: unknown, where: string): string {
  if (typeof value !== "string") fail(where, "expected a string");
  return value;
}

function optionalString(value: unknown, where: string): string | null {
  if (value === undefined || value === null) return null;
  return stringValue(value, where);
}

function numberValue(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(where, "expected a number");
  return value;
}

function integerValue(value: unknown, where: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const parsed = numberValue(value, where);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) fail(where, `expected an integer from ${min} to ${max}`);
  return parsed;
}

function optionalNumber(value: unknown, where: string): number | null {
  if (value === undefined || value === null) return null;
  return numberValue(value, where);
}

function booleanValue(value: unknown, where: string): boolean {
  if (typeof value !== "boolean") fail(where, "expected a boolean");
  return value;
}

function optionalBoolean(value: unknown, where: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return booleanValue(value, where);
}

function stringArray(value: unknown, where: string): string[] {
  if (!Array.isArray(value)) fail(where, "expected an array of strings");
  const result: string[] = [];
  for (const [index, entry] of value.entries()) result.push(stringValue(entry, `${where}[${index}]`));
  return result;
}

function optionalStringArray(value: unknown, where: string, fallback: string[] = []): string[] {
  if (value === undefined) return [...fallback];
  return stringArray(value, where);
}

function enumValue<T extends string>(value: unknown, where: string, values: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !values.includes(value as T)) fail(where, `expected one of ${values.join(", ")}`);
  return value as T;
}

function optionalEnum<T extends string>(value: unknown, where: string, values: readonly T[]): T | null {
  if (value === undefined || value === null) return null;
  return enumValue(value, where, values);
}

function stringRecord(value: unknown, where: string): Record<string, string> {
  const record = expectRecord(value, where);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    result[key] = stringValue(entry, `${where}.${key}`);
  }
  return result;
}

function optionalStringRecord(value: unknown, where: string): Record<string, string> {
  if (value === undefined) return {};
  return stringRecord(value, where);
}

export function expandHome(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  if (value.startsWith("~/")) return join(homeDir, value.slice(2));
  if (value.startsWith("~")) fail("path", `cannot expand ${value}; use ~ or ~/...`);
  return value;
}

export function resolveUserPath(value: string, homeDir: string, where: string): string {
  let expanded: string;
  try {
    expanded = expandHome(value, homeDir);
  } catch (error) {
    fail(where, error instanceof Error ? error.message : String(error));
  }
  if (!expanded.startsWith("/")) fail(where, "expected an absolute path or ~/...");
  return resolve(expanded);
}

export function assertMountablePath(normalized: string, where = "mount"): void {
  if (normalized === "/") fail(where, "cannot mount /");
  if (normalized === "/etc/gondolin" || normalized.startsWith("/etc/gondolin/")) {
    fail(where, "cannot mount /etc/gondolin; it is reserved by Gondolin");
  }
  for (const reserved of RESERVED_MOUNT_PATHS) {
    if (normalized === reserved) fail(where, `cannot mount ${reserved}; it is reserved by the VM`);
  }
}

function parseMountPath(value: unknown, where: string, homeDir: string): string {
  const raw = stringValue(value, where);
  if (raw.length === 0) fail(where, "path cannot be empty");
  const normalized = resolveUserPath(raw, homeDir, where);
  assertMountablePath(normalized, where);
  return normalized;
}

function parseMountPolicy(value: unknown, where: string): MountPolicy {
  if (value === undefined) return { readonly: false, hide: [], hideWriteMode: "deny" };
  const record = expectRecord(value, where);
  checkKeys(record, ["readonly", "hide", "hideWriteMode"], where);
  return {
    readonly: optionalBoolean(record.readonly, `${where}.readonly`, false),
    hide: optionalStringArray(record.hide, `${where}.hide`),
    hideWriteMode: enumValue(record.hideWriteMode, `${where}.hideWriteMode`, ["deny", "tmpfs"] as const, "deny"),
  };
}

function parseMountEntry(value: unknown, where: string, homeDir: string, defaults: MountPolicy): MountConfig {
  if (typeof value === "string") {
    return { path: parseMountPath(value, where, homeDir), ...defaults };
  }
  const record = expectRecord(value, where);
  checkKeys(record, ["path", "readonly", "hide", "hideWriteMode"], where);
  const pathValue = parseMountPath(record.path, `${where}.path`, homeDir);
  return {
    path: pathValue,
    readonly: optionalBoolean(record.readonly, `${where}.readonly`, defaults.readonly),
    hide: record.hide === undefined ? [...defaults.hide] : stringArray(record.hide, `${where}.hide`),
    hideWriteMode: record.hideWriteMode === undefined
      ? defaults.hideWriteMode
      : enumValue(record.hideWriteMode, `${where}.hideWriteMode`, ["deny", "tmpfs"] as const, defaults.hideWriteMode),
  };
}

function parseMounts(value: unknown, where: string, homeDir: string, defaults: MountPolicy): MountConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(where, "expected an array");
  const mounts = value.map((entry, index) => parseMountEntry(entry, `${where}[${index}]`, homeDir, defaults));
  const seen = new Set<string>();
  for (const mount of mounts) {
    if (seen.has(mount.path)) fail(where, `duplicate mount path ${mount.path}`);
    seen.add(mount.path);
  }
  return mounts;
}

function parseVm(value: unknown, where: string, homeDir: string): SandboxConfig["vm"] {
  if (value === undefined) {
    return {
      memory: "1G",
      cpus: 2,
      image: null,
      vmm: "auto",
      qemuPath: null,
      krunRunnerPath: null,
      rootfs: { mode: null, size: null },
      startTimeoutMs: 120000,
      maxQueuedExecs: null,
      debug: false,
      mitmCertDir: null,
    };
  }
  const record = expectRecord(value, where);
  checkKeys(record, ["memory", "cpus", "image", "vmm", "qemuPath", "krunRunnerPath", "rootfs", "startTimeoutMs", "maxQueuedExecs", "debug", "mitmCertDir"], where);
  let rootfs: SandboxConfig["vm"]["rootfs"] = { mode: null, size: null };
  if (record.rootfs !== undefined) {
    const root = expectRecord(record.rootfs, `${where}.rootfs`);
    checkKeys(root, ["mode", "size"], `${where}.rootfs`);
    const size = root.size;
    if (size !== undefined && size !== null && typeof size !== "string" && typeof size !== "number") {
      fail(`${where}.rootfs.size`, "expected a string or number");
    }
    rootfs = {
      mode: optionalEnum(root.mode, `${where}.rootfs.mode`, ["cow", "memory", "readonly"] as const),
      size: size === undefined || size === null ? null : size,
    };
  }
  let debug: boolean | string[] = false;
  if (record.debug !== undefined) {
    if (typeof record.debug === "boolean") debug = record.debug;
    else {
      const flags = stringArray(record.debug, `${where}.debug`);
      for (const flag of flags) {
        if (!DEBUG_FLAGS.has(flag)) fail(`${where}.debug`, `unknown debug flag ${flag}`);
      }
      debug = flags;
    }
  }
  const qemuPathRaw = optionalString(record.qemuPath, `${where}.qemuPath`);
  const krunRunnerPathRaw = optionalString(record.krunRunnerPath, `${where}.krunRunnerPath`);
  const mitmCertDirRaw = optionalString(record.mitmCertDir, `${where}.mitmCertDir`);
  return {
    memory: record.memory === undefined ? "1G" : stringValue(record.memory, `${where}.memory`),
    cpus: record.cpus === undefined ? 2 : integerValue(record.cpus, `${where}.cpus`, 1),
    image: optionalString(record.image, `${where}.image`),
    vmm: enumValue(record.vmm, `${where}.vmm`, ["auto", "qemu", "krun"] as const, "auto"),
    qemuPath: qemuPathRaw === null ? null : resolveUserPath(qemuPathRaw, homeDir, `${where}.qemuPath`),
    krunRunnerPath: krunRunnerPathRaw === null ? null : resolveUserPath(krunRunnerPathRaw, homeDir, `${where}.krunRunnerPath`),
    rootfs,
    startTimeoutMs: record.startTimeoutMs === undefined ? 120000 : numberValue(record.startTimeoutMs, `${where}.startTimeoutMs`),
    maxQueuedExecs: record.maxQueuedExecs === undefined || record.maxQueuedExecs === null
      ? null
      : integerValue(record.maxQueuedExecs, `${where}.maxQueuedExecs`, 1),
    debug,
    mitmCertDir: mitmCertDirRaw === null ? null : resolveUserPath(mitmCertDirRaw, homeDir, `${where}.mitmCertDir`),
  };
}

function parseEnvironment(value: unknown, where: string): SandboxConfig["environment"] {
  if (value === undefined) return { pass: [], set: {} };
  const record = expectRecord(value, where);
  checkKeys(record, ["pass", "set"], where);
  return {
    pass: optionalStringArray(record.pass, `${where}.pass`),
    set: optionalStringRecord(record.set, `${where}.set`),
  };
}

function parseSecrets(value: unknown, where: string): Record<string, SecretConfig> {
  if (value === undefined) return {};
  const record = expectRecord(value, where);
  const result: Record<string, SecretConfig> = {};
  for (const [name, entry] of Object.entries(record)) {
    const whereEntry = `${where}.${name}`;
    const secret = expectRecord(entry, whereEntry);
    checkKeys(secret, ["fromEnv", "hosts", "placeholder"], whereEntry);
    const hosts = stringArray(secret.hosts, `${whereEntry}.hosts`);
    if (hosts.length === 0) fail(`${whereEntry}.hosts`, "at least one host pattern is required");
    result[name] = {
      fromEnv: secret.fromEnv === undefined ? name : stringValue(secret.fromEnv, `${whereEntry}.fromEnv`),
      hosts,
      placeholder: optionalString(secret.placeholder, `${whereEntry}.placeholder`),
    };
  }
  return result;
}

function parseHttp(value: unknown, where: string, homeDir: string): SandboxConfig["network"]["http"] {
  if (value === undefined) {
    return {
      allowedHosts: [],
      allowedInternalHosts: [],
      blockInternalRanges: true,
      allowWebSockets: false,
      maxHttpBodyBytes: null,
      maxHttpResponseBodyBytes: null,
      replaceSecretsInQuery: false,
      secretPlaceholderMode: "shared",
      secretMarkerEnv: "GONDOLIN_SECRET",
      policyFile: null,
    };
  }
  const record = expectRecord(value, where);
  checkKeys(record, ["allowedHosts", "allowedInternalHosts", "blockInternalRanges", "allowWebSockets", "maxHttpBodyBytes", "maxHttpResponseBodyBytes", "replaceSecretsInQuery", "secretPlaceholderMode", "secretMarkerEnv", "policyFile"], where);
  const marker = record.secretMarkerEnv;
  if (marker !== undefined && marker !== null && typeof marker !== "string") fail(`${where}.secretMarkerEnv`, "expected a string or null");
  const policyRaw = optionalString(record.policyFile, `${where}.policyFile`);
  const secretPlaceholderMode = enumValue(record.secretPlaceholderMode, `${where}.secretPlaceholderMode`, ["shared", "unique"] as const, "shared");
  const secretMarkerEnv = marker === undefined
    ? (secretPlaceholderMode === "shared" ? "GONDOLIN_SECRET" : null)
    : marker;
  if (secretPlaceholderMode === "unique" && secretMarkerEnv !== null) {
    fail(`${where}.secretMarkerEnv`, "secretMarkerEnv requires secretPlaceholderMode shared");
  }
  return {
    allowedHosts: optionalStringArray(record.allowedHosts, `${where}.allowedHosts`),
    allowedInternalHosts: optionalStringArray(record.allowedInternalHosts, `${where}.allowedInternalHosts`),
    blockInternalRanges: optionalBoolean(record.blockInternalRanges, `${where}.blockInternalRanges`, true),
    allowWebSockets: optionalBoolean(record.allowWebSockets, `${where}.allowWebSockets`, false),
    maxHttpBodyBytes: optionalNumber(record.maxHttpBodyBytes, `${where}.maxHttpBodyBytes`),
    maxHttpResponseBodyBytes: optionalNumber(record.maxHttpResponseBodyBytes, `${where}.maxHttpResponseBodyBytes`),
    replaceSecretsInQuery: optionalBoolean(record.replaceSecretsInQuery, `${where}.replaceSecretsInQuery`, false),
    secretPlaceholderMode,
    secretMarkerEnv,
    policyFile: policyRaw === null ? null : resolveUserPath(policyRaw, homeDir, `${where}.policyFile`),
  };
}

function parseDns(value: unknown, where: string): SandboxConfig["network"]["dns"] {
  if (value === undefined) {
    return { mode: null, trustedServers: [], syntheticIPv4: null, syntheticIPv6: null, syntheticTtlSeconds: null, syntheticHostMapping: null };
  }
  const record = expectRecord(value, where);
  checkKeys(record, ["mode", "trustedServers", "syntheticIPv4", "syntheticIPv6", "syntheticTtlSeconds", "syntheticHostMapping"], where);
  return {
    mode: optionalEnum(record.mode, `${where}.mode`, ["synthetic", "trusted", "open"] as const),
    trustedServers: optionalStringArray(record.trustedServers, `${where}.trustedServers`),
    syntheticIPv4: optionalString(record.syntheticIPv4, `${where}.syntheticIPv4`),
    syntheticIPv6: optionalString(record.syntheticIPv6, `${where}.syntheticIPv6`),
    syntheticTtlSeconds: optionalNumber(record.syntheticTtlSeconds, `${where}.syntheticTtlSeconds`),
    syntheticHostMapping: optionalEnum(record.syntheticHostMapping, `${where}.syntheticHostMapping`, ["single", "per-host"] as const),
  };
}

function parseNetwork(value: unknown, where: string, homeDir: string): SandboxConfig["network"] {
  if (value === undefined) {
    return {
      enabled: false,
      http: parseHttp(undefined, `${where}.http`, homeDir),
      dns: parseDns(undefined, `${where}.dns`),
      tcp: { hosts: {} },
      secrets: {},
    };
  }
  const record = expectRecord(value, where);
  checkKeys(record, ["enabled", "http", "dns", "tcp", "secrets"], where);
  let tcp = { hosts: {} as Record<string, string> };
  if (record.tcp !== undefined) {
    const tcpRecord = expectRecord(record.tcp, `${where}.tcp`);
    checkKeys(tcpRecord, ["hosts"], `${where}.tcp`);
    tcp = { hosts: optionalStringRecord(tcpRecord.hosts, `${where}.tcp.hosts`) };
  }
  return {
    enabled: optionalBoolean(record.enabled, `${where}.enabled`, false),
    http: parseHttp(record.http, `${where}.http`, homeDir),
    dns: parseDns(record.dns, `${where}.dns`),
    tcp,
    secrets: parseSecrets(record.secrets, `${where}.secrets`),
  };
}

function parseSsh(value: unknown, where: string, homeDir: string): SandboxConfig["ssh"] {
  const defaultAccess = { enabled: false, user: "root", listenHost: "127.0.0.1", listenPort: 0 };
  const defaultEgress = {
    enabled: false,
    allowedHosts: [] as string[],
    agentEnv: null as string | null,
    knownHostsFile: null as string | null,
    credentials: {} as Record<string, SshCredentialConfig>,
    execPolicy: { mode: "git" as const, repositories: ["*"], allowPush: false },
  };
  if (value === undefined) return { access: defaultAccess, egress: defaultEgress };
  const record = expectRecord(value, where);
  checkKeys(record, ["access", "egress"], where);
  let access = defaultAccess;
  if (record.access !== undefined) {
    const accessRecord = expectRecord(record.access, `${where}.access`);
    checkKeys(accessRecord, ["enabled", "user", "listenHost", "listenPort"], `${where}.access`);
    access = {
      enabled: optionalBoolean(accessRecord.enabled, `${where}.access.enabled`, false),
      user: accessRecord.user === undefined ? "root" : stringValue(accessRecord.user, `${where}.access.user`),
      listenHost: accessRecord.listenHost === undefined ? "127.0.0.1" : stringValue(accessRecord.listenHost, `${where}.access.listenHost`),
      listenPort: accessRecord.listenPort === undefined ? 0 : integerValue(accessRecord.listenPort, `${where}.access.listenPort`, 0, 65535),
    };
  }
  let egress = defaultEgress;
  if (record.egress !== undefined) {
    const egressRecord = expectRecord(record.egress, `${where}.egress`);
    checkKeys(egressRecord, ["enabled", "allowedHosts", "agentEnv", "knownHostsFile", "credentials", "execPolicy"], `${where}.egress`);
    let credentials: Record<string, SshCredentialConfig> = {};
    if (egressRecord.credentials !== undefined) {
      const creds = expectRecord(egressRecord.credentials, `${where}.egress.credentials`);
      for (const [host, entry] of Object.entries(creds)) {
        const whereCred = `${where}.egress.credentials.${host}`;
        const cred = expectRecord(entry, whereCred);
        checkKeys(cred, ["username", "privateKeyFile", "passphraseEnv"], whereCred);
        credentials[host] = {
          username: optionalString(cred.username, `${whereCred}.username`),
          privateKeyFile: resolveUserPath(stringValue(cred.privateKeyFile, `${whereCred}.privateKeyFile`), homeDir, `${whereCred}.privateKeyFile`),
          passphraseEnv: optionalString(cred.passphraseEnv, `${whereCred}.passphraseEnv`),
        };
      }
    }
    let execPolicy = { ...defaultEgress.execPolicy } as SandboxConfig["ssh"]["egress"]["execPolicy"];
    if (egressRecord.execPolicy !== undefined) {
      const policy = expectRecord(egressRecord.execPolicy, `${where}.egress.execPolicy`);
      checkKeys(policy, ["mode", "repositories", "allowPush"], `${where}.egress.execPolicy`);
      execPolicy = {
        mode: enumValue(policy.mode, `${where}.egress.execPolicy.mode`, ["default", "deny", "allow", "git"] as const, "git"),
        repositories: policy.repositories === undefined ? ["*"] : stringArray(policy.repositories, `${where}.egress.execPolicy.repositories`),
        allowPush: optionalBoolean(policy.allowPush, `${where}.egress.execPolicy.allowPush`, false),
      };
    }
    const knownHostsRaw = optionalString(egressRecord.knownHostsFile, `${where}.egress.knownHostsFile`);
    egress = {
      enabled: optionalBoolean(egressRecord.enabled, `${where}.egress.enabled`, false),
      allowedHosts: optionalStringArray(egressRecord.allowedHosts, `${where}.egress.allowedHosts`),
      agentEnv: optionalString(egressRecord.agentEnv, `${where}.egress.agentEnv`),
      knownHostsFile: knownHostsRaw === null ? null : resolveUserPath(knownHostsRaw, homeDir, `${where}.egress.knownHostsFile`),
      credentials,
      execPolicy,
    };
  }
  if (egress.enabled && egress.allowedHosts.length === 0) {
    fail(`${where}.egress.allowedHosts`, "at least one allowed host is required when ssh egress is enabled");
  }
  return { access, egress };
}

function parseRemote(value: unknown, where: string): SandboxConfig["remote"] {
  if (value === undefined) return { enabled: false, command: [] };
  const record = expectRecord(value, where);
  checkKeys(record, ["enabled", "command"], where);
  const command = optionalStringArray(record.command, `${where}.command`);
  if (command.some((part) => part.length === 0)) fail(`${where}.command`, "command entries cannot be empty");
  const enabled = optionalBoolean(record.enabled, `${where}.enabled`, false);
  if (enabled && command.length === 0) fail(`${where}.command`, "a remote command is required when remote is enabled");
  return { enabled, command };
}

function parseIngress(value: unknown, where: string): SandboxConfig["ingress"] {
  if (value === undefined) return { enabled: false, listenHost: "127.0.0.1", listenPort: 0, allowWebSockets: false, routes: [] };
  const record = expectRecord(value, where);
  checkKeys(record, ["enabled", "listenHost", "listenPort", "allowWebSockets", "routes"], where);
  let routes: SandboxConfig["ingress"]["routes"] = [];
  if (record.routes !== undefined) {
    if (!Array.isArray(record.routes)) fail(`${where}.routes`, "expected an array");
    routes = record.routes.map((entry, index) => {
      const whereRoute = `${where}.routes[${index}]`;
      const route = expectRecord(entry, whereRoute);
      checkKeys(route, ["prefix", "port", "stripPrefix"], whereRoute);
      const prefix = stringValue(route.prefix, `${whereRoute}.prefix`);
      if (!prefix.startsWith("/") || /\s/.test(prefix)) fail(`${whereRoute}.prefix`, "expected an absolute path prefix without whitespace");
      return {
        prefix,
        port: integerValue(route.port, `${whereRoute}.port`, 1, 65535),
        stripPrefix: optionalBoolean(route.stripPrefix, `${whereRoute}.stripPrefix`, true),
      };
    });
  }
  return {
    enabled: optionalBoolean(record.enabled, `${where}.enabled`, false),
    listenHost: record.listenHost === undefined ? "127.0.0.1" : stringValue(record.listenHost, `${where}.listenHost`),
    listenPort: record.listenPort === undefined ? 0 : integerValue(record.listenPort, `${where}.listenPort`, 0, 65535),
    allowWebSockets: optionalBoolean(record.allowWebSockets, `${where}.allowWebSockets`, false),
    routes,
  };
}

export function parseConfig(raw: unknown, context: ParseContext = { homeDir: homedir() }): SandboxConfig {
  const value = raw === undefined || raw === null ? {} : raw;
  const record = expectRecord(value, "config");
  checkKeys(record, ["version", "vm", "workspace", "mounts", "environment", "network", "ssh", "remote", "ingress"], "config");
  if (record.version !== undefined && record.version !== 1) fail("config.version", `unsupported version ${String(record.version)}; expected 1`);
  const workspace = parseMountPolicy(record.workspace, "config.workspace");
  const mountDefaults: MountPolicy = { readonly: false, hide: [], hideWriteMode: "deny" };
  const mounts = parseMounts(record.mounts, "config.mounts", context.homeDir, mountDefaults);
  const environment = parseEnvironment(record.environment, "config.environment");
  const network = parseNetwork(record.network, "config.network", context.homeDir);
  const ssh = parseSsh(record.ssh, "config.ssh", context.homeDir);
  const remote = parseRemote(record.remote, "config.remote");
  const ingress = parseIngress(record.ingress, "config.ingress");
  const vm = parseVm(record.vm, "config.vm", context.homeDir);

  if (ssh.egress.enabled && !network.enabled) fail("config.ssh.egress.enabled", "requires config.network.enabled to be true");
  if (remote.enabled && ssh.egress.agentEnv !== null) fail("config.ssh.egress.agentEnv", "host ssh-agent is not supported with a remote daemon; use credentials instead");
  if (network.enabled && (ssh.egress.enabled || Object.keys(network.tcp.hosts).length > 0)) {
    if (network.dns.mode !== null && network.dns.mode !== "synthetic") {
      fail("config.network.dns.mode", "ssh egress and tcp.hosts require synthetic DNS");
    }
    if (network.dns.syntheticHostMapping !== null && network.dns.syntheticHostMapping !== "per-host") {
      fail("config.network.dns.syntheticHostMapping", "ssh egress and tcp.hosts require per-host synthetic DNS");
    }
  }
  const secretNames = Object.keys(network.secrets);
  for (const name of secretNames) {
    if (Object.prototype.hasOwnProperty.call(environment.set, name) || environment.pass.includes(name)) {
      fail(`config.network.secrets.${name}`, "secret name conflicts with environment.set or environment.pass");
    }
    if (name.length === 0) fail("config.network.secrets", "secret names cannot be empty");
  }
  return { version: 1, vm, workspace, mounts, environment, network, ssh, remote, ingress };
}

export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env, homeDir: string = homedir()): string {
  const override = env.PI_GONDOLIN_SANDBOX_CONFIG;
  if (override && override.length > 0) return resolveUserPath(override, homeDir, "PI_GONDOLIN_SANDBOX_CONFIG");
  const xdgConfigHome = env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.length > 0 ? env.XDG_CONFIG_HOME : join(homeDir, ".config");
  return resolve(join(xdgConfigHome, "pi", "gondolin-sandbox.json"));
}

export function loadConfigFile(configPath: string, context: ParseContext = { homeDir: homedir() }): SandboxConfig {
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return parseConfig(undefined, context);
    throw new ConfigError(`cannot read config ${configPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ConfigError(`config ${configPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseConfig(raw, context);
}
