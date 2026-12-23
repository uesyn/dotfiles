import path from 'node:path';
import { createHttpHooks, nativeMounts } from '@earendil-works/gondolin';
import { compilePolicy, evaluatePolicy } from '../network/policy.js';
export { validatePolicy as validateNetworkPolicy } from '../network/policy.js';

// These are intentionally a restricted serializable subset, not arbitrary VMOptions.
// Native command/connection options are absent: this prototype only starts local VMs.
const keys = new Set(['piEnvPath', 'memory', 'cpus', 'networkPolicy', 'mounts', 'image', 'vmm', 'rootfs', 'env', 'startTimeoutMs']);
export function vmOptions(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new TypeError('config must be an object');
  for (const k of Object.keys(config)) if (!keys.has(k)) throw new Error(`unknown setting: ${k}`);
  if (typeof config.piEnvPath !== 'string' || !path.isAbsolute(config.piEnvPath)) throw new Error('piEnvPath must be absolute');
  const cpus = config.cpus ?? 2, memory = config.memory ?? '1G';
  if (!Number.isSafeInteger(cpus) || cpus < 1) throw new Error('cpus must be a positive integer');
  if (typeof memory !== 'string' || !/^[1-9]\d*[KMGTP]?$/i.test(memory)) throw new Error('invalid memory');
  const policy = config.networkPolicy === undefined ? { defaultAction: 'deny', rules: [] } : config.networkPolicy;
  const compiledPolicy = compilePolicy(policy);
  if (config.image !== undefined && (typeof config.image !== 'string' || !config.image)) throw new Error('invalid image');
  if (config.vmm !== undefined && !['qemu','krun','firecracker'].includes(config.vmm)) throw new Error('invalid vmm');
  if (config.startTimeoutMs !== undefined && (!Number.isSafeInteger(config.startTimeoutMs) || config.startTimeoutMs < 1)) throw new Error('invalid startTimeoutMs');
  if (config.env !== undefined && (!config.env || Array.isArray(config.env) || typeof config.env !== 'object' || Object.entries(config.env).some(([k,v]) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || typeof v !== 'string'))) throw new Error('invalid env');
  if (config.rootfs !== undefined) {
    const r = config.rootfs;
    if (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => !['mode','size'].includes(k)) || (r.mode !== undefined && !['memory','cow','readonly'].includes(r.mode)) || (r.size !== undefined && !((typeof r.size === 'string' && /^[1-9]\d*[KMGTP]?$/i.test(r.size)) || (Number.isSafeInteger(r.size) && r.size > 0)))) throw new Error('invalid rootfs');
  }
  const mounts = {};
  if (config.mounts !== undefined && !Array.isArray(config.mounts)) throw new Error('mounts must be an array');
  for (const mount of config.mounts ?? []) {
    if (!mount || typeof mount !== 'object' || Object.keys(mount).some(k => !['host','guest','readOnly'].includes(k)) || typeof mount.host !== 'string' || !path.isAbsolute(mount.host) || typeof mount.guest !== 'string' || !path.posix.isAbsolute(mount.guest) || path.posix.normalize(mount.guest) !== mount.guest || mount.guest === '/' || (mount.readOnly !== undefined && typeof mount.readOnly !== 'boolean') || Object.hasOwn(mounts, mount.guest)) throw new Error('invalid mount');
    mounts[mount.guest] = nativeMounts.host(mount.host, { readonly: mount.readOnly ?? false });
  }
  const { httpHooks } = createHttpHooks({ allowedHosts: ['*'], isRequestAllowed: request => evaluatePolicy(compiledPolicy, {url:request.url, method:request.method}).action === 'allow' });
  return {
    cpus, memory, httpHooks,
    sandbox: { ...(config.image !== undefined ? {imagePath: config.image} : {}), ...(config.vmm !== undefined ? {vmm: config.vmm} : {}), netEnabled: true },
    ...(Object.keys(mounts).length ? {vfs:{mounts}} : {}),
    ...(config.rootfs !== undefined ? {rootfs: config.rootfs} : {}),
    ...(config.env !== undefined ? {env: config.env} : {}),
    ...(config.startTimeoutMs !== undefined ? {startTimeoutMs: config.startTimeoutMs} : {}),
  };
}
