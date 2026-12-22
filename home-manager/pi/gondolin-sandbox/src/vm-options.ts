import { readFileSync } from "node:fs";
import {
  ReadonlyProvider,
  RealFSProvider,
  ShadowProvider,
  createDjsHooks,
  createHttpHooks,
  createShadowPathPredicate,
  djsHooksOptionsFromFile,
  getInfoFromSshExecRequest,
  nativeMounts,
} from "@earendil-works/gondolin";
import type {
  CreateHttpHooksOptions,
  DebugLogFn,
  DnsOptions,
  HttpHooks,
  SshOptions,
  VMOptions,
  VirtualProvider,
} from "@earendil-works/gondolin";
import type { SandboxConfig } from "./config.ts";
import type { ResolvedMount } from "./mounts.ts";

export type BuildVmOptionsContext = {
  hostEnv: NodeJS.ProcessEnv;
  homeDir: string;
  debugLog?: DebugLogFn;
};

function buildMountProvider(mount: ResolvedMount, remote: boolean): VirtualProvider {
  if (remote) {
    // Remote daemons reject same-path controller mounts whose path is under
    // the controller's home, temp or cwd. A daemon-side host mount keeps the
    // host and guest path identical and stays on the daemon's fast path.
    return nativeMounts.host(mount.path, {
      readonly: mount.readonly,
      ...(mount.hide.length > 0 ? { hide: mount.hide } : {}),
      hideWriteMode: mount.hideWriteMode,
    });
  }
  let provider: VirtualProvider = new RealFSProvider(mount.path);
  if (mount.hide.length > 0) {
    provider = new ShadowProvider(provider, {
      shouldShadow: createShadowPathPredicate(mount.hide),
      writeMode: mount.hideWriteMode,
    });
  }
  if (mount.readonly) provider = new ReadonlyProvider(provider);
  return provider;
}

function buildHttpHooks(config: SandboxConfig, context: BuildVmOptionsContext): { httpHooks?: HttpHooks; env: Record<string, string> } {
  if (!config.network.enabled) return { env: {} };
  const http = config.network.http;
  const secrets: NonNullable<CreateHttpHooksOptions["secrets"]> = {};
  for (const [name, secret] of Object.entries(config.network.secrets)) {
    const value = context.hostEnv[secret.fromEnv];
    if (value === undefined) {
      throw new Error(`secret ${name} needs host environment variable ${secret.fromEnv}`);
    }
    secrets[name] = {
      hosts: secret.hosts,
      value,
      ...(secret.placeholder === null ? {} : { placeholder: secret.placeholder }),
    };
  }
  const options: CreateHttpHooksOptions = {
    allowedHosts: http.allowedHosts,
    allowedInternalHosts: http.allowedInternalHosts,
    blockInternalRanges: http.blockInternalRanges,
    replaceSecretsInQuery: http.replaceSecretsInQuery,
    secretPlaceholderMode: http.secretPlaceholderMode,
    secretMarkerEnv: http.secretMarkerEnv,
    secrets,
  };
  if (http.policyFile !== null) {
    let djs;
    try {
      djs = createDjsHooks(djsHooksOptionsFromFile(http.policyFile));
    } catch (error) {
      throw new Error(`cannot load HTTP policy ${http.policyFile}: ${error instanceof Error ? error.message : String(error)}`);
    }
    Object.assign(options, djs);
  }
  const result = createHttpHooks(options);
  return { httpHooks: result.httpHooks, env: result.env };
}

function buildDnsOptions(config: SandboxConfig): DnsOptions | undefined {
  if (!config.network.enabled) return undefined;
  const dns = config.network.dns;
  const options: DnsOptions = {};
  if (dns.mode !== null) options.mode = dns.mode;
  if (dns.trustedServers.length > 0) options.trustedServers = dns.trustedServers;
  if (dns.syntheticIPv4 !== null) options.syntheticIPv4 = dns.syntheticIPv4;
  if (dns.syntheticIPv6 !== null) options.syntheticIPv6 = dns.syntheticIPv6;
  if (dns.syntheticTtlSeconds !== null) options.syntheticTtlSeconds = dns.syntheticTtlSeconds;
  if (dns.syntheticHostMapping !== null) options.syntheticHostMapping = dns.syntheticHostMapping;
  return Object.keys(options).length > 0 ? options : undefined;
}

function buildSshOptions(config: SandboxConfig, context: BuildVmOptionsContext): SshOptions | undefined {
  if (!config.network.enabled || !config.ssh.egress.enabled) return undefined;
  const egress = config.ssh.egress;
  if (config.remote.enabled && egress.agentEnv !== null) {
    throw new Error("ssh.egress.agentEnv is not supported with a remote daemon; use ssh.egress.credentials");
  }
  const options: SshOptions = { allowedHosts: egress.allowedHosts };
  if (egress.agentEnv !== null) {
    const socketPath = context.hostEnv[egress.agentEnv];
    if (!socketPath) throw new Error(`ssh.egress.agentEnv needs host environment variable ${egress.agentEnv}`);
    options.agent = socketPath;
  }
  if (egress.knownHostsFile !== null) options.knownHostsFile = egress.knownHostsFile;
  const credentials: SshOptions["credentials"] = {};
  for (const [host, credential] of Object.entries(egress.credentials)) {
    let privateKey: string;
    try {
      privateKey = readFileSync(credential.privateKeyFile, "utf8");
    } catch (error) {
      throw new Error(`cannot read ssh private key for ${host} (${credential.privateKeyFile}): ${error instanceof Error ? error.message : String(error)}`);
    }
    let passphrase: string | undefined;
    if (credential.passphraseEnv !== null) {
      passphrase = context.hostEnv[credential.passphraseEnv];
      if (passphrase === undefined) throw new Error(`ssh credential for ${host} needs host environment variable ${credential.passphraseEnv}`);
    }
    credentials[host] = {
      ...(credential.username === null ? {} : { username: credential.username }),
      privateKey,
      ...(passphrase === undefined ? {} : { passphrase }),
    };
  }
  if (Object.keys(credentials).length > 0) options.credentials = credentials;
  if (egress.execPolicy.mode === "deny") {
    options.execPolicy = () => ({ allow: false, message: "ssh denied by sandbox policy" });
  } else if (egress.execPolicy.mode === "git") {
    const repositories = new Set(egress.execPolicy.repositories);
    const allowPush = egress.execPolicy.allowPush;
    options.execPolicy = (request) => {
      const info = getInfoFromSshExecRequest(request);
      if (!info) return { allow: false, message: "non-git ssh commands are denied by sandbox policy" };
      if (info.service === "git-receive-pack" && !allowPush) {
        return { allow: false, message: "git push is denied by sandbox policy" };
      }
      if (info.service !== "git-upload-pack" && info.service !== "git-receive-pack") {
        return { allow: false, message: `ssh service ${info.service} is denied by sandbox policy` };
      }
      if (!repositories.has("*") && !repositories.has(info.repo)) {
        return { allow: false, message: `repository ${info.repo} is not allowed by sandbox policy` };
      }
      return { allow: true };
    };
  }
  return options;
}

export function buildVmOptions(config: SandboxConfig, mounts: ResolvedMount[], context: BuildVmOptionsContext): VMOptions {
  const providers: Record<string, VirtualProvider> = {};
  for (const mount of mounts) providers[mount.path] = buildMountProvider(mount, config.remote.enabled);

  const { httpHooks, env: hookEnv } = buildHttpHooks(config, context);
  const env: Record<string, string> = { HOME: context.homeDir };
  for (const [key, value] of Object.entries(config.environment.set)) env[key] = value;
  for (const name of config.environment.pass) {
    const value = context.hostEnv[name];
    if (value !== undefined) env[name] = value;
  }
  for (const [key, value] of Object.entries(hookEnv)) env[key] = value;

  const dns = buildDnsOptions(config);
  const ssh = buildSshOptions(config, context);
  const tcp = config.network.enabled && Object.keys(config.network.tcp.hosts).length > 0
    ? { hosts: { ...config.network.tcp.hosts } }
    : undefined;

  const rootfs: NonNullable<VMOptions["rootfs"]> = {};
  if (config.vm.rootfs.mode !== null) rootfs.mode = config.vm.rootfs.mode;
  if (config.vm.rootfs.size !== null) rootfs.size = config.vm.rootfs.size;

  const options: VMOptions = {
    memory: config.vm.memory,
    cpus: config.vm.cpus,
    startTimeoutMs: config.vm.startTimeoutMs,
    sessionLabel: "pi gondolin-sandbox",
    env,
    vfs: { mounts: providers },
    sandbox: {
      netEnabled: config.network.enabled,
      debug: config.vm.debug,
      ...(config.vm.vmm === "auto" ? {} : { vmm: config.vm.vmm }),
      ...(config.vm.qemuPath === null ? {} : { qemuPath: config.vm.qemuPath }),
      ...(config.vm.krunRunnerPath === null ? {} : { krunRunnerPath: config.vm.krunRunnerPath }),
      ...(config.vm.maxQueuedExecs === null ? {} : { maxQueuedExecs: config.vm.maxQueuedExecs }),
      ...(config.vm.mitmCertDir === null ? {} : { mitmCertDir: config.vm.mitmCertDir }),
      ...(config.vm.image !== null && !config.remote.enabled ? { imagePath: config.vm.image } : {}),
    },
    ...(Object.keys(rootfs).length > 0 ? { rootfs } : {}),
    ...(httpHooks === undefined ? {} : { httpHooks }),
    ...(dns === undefined ? {} : { dns }),
    ...(tcp === undefined ? {} : { tcp }),
    ...(ssh === undefined ? {} : { ssh }),
    ...(config.network.enabled && config.network.http.maxHttpBodyBytes !== null ? { maxHttpBodyBytes: config.network.http.maxHttpBodyBytes } : {}),
    ...(config.network.enabled && config.network.http.maxHttpResponseBodyBytes !== null ? { maxHttpResponseBodyBytes: config.network.http.maxHttpResponseBodyBytes } : {}),
    ...(config.network.enabled ? { allowWebSockets: config.network.http.allowWebSockets } : {}),
    ...(config.remote.enabled
      ? {
          native: {
            remote: true,
            command: [...config.remote.command],
            ...(config.vm.image === null ? {} : { image: config.vm.image }),
          },
        }
      : {}),
    ...(context.debugLog === undefined ? {} : { debugLog: context.debugLog }),
  };
  return options;
}
