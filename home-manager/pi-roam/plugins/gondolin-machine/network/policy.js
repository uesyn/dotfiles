// Shared, side-effect-free HTTP policy evaluator used by both the UI and VM.
export const POLICY_LIMITS = Object.freeze({ rules: 256, depth: 4, children: 32, nodes: 1024, value: 4096, name: 100 });
const token = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, allowed) => Object.keys(value).every(k => allowed.includes(k));
export class PolicyError extends Error {
  constructor(code, message) {
    super(`Invalid network policy: ${message}`);
    this.code = code;
  }
}
const fail = (code, message) => { throw new PolicyError(code, message); };

// URL implements the same IDNA and IP parsing on both sides. Strip only the DNS
// root dot; an empty label elsewhere is not a valid configured domain.
function normalizeHost(value) {
  if (typeof value !== 'string' || !value || value.length > 253 || /[\s\/@?#\\%]/u.test(value)) fail('invalidHost', 'invalid host');
  let url;
  try { url = new URL(`http://${value}/`); } catch { fail('invalidHost', 'invalid host'); }
  if (url.port || url.username || url.password || (value.startsWith('[') ? !/^\[[^\]]+\]$/.test(value) : value.includes(':'))) fail('hostPort', 'host must not include a port');
  const h = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!h || (!h.startsWith('[') && (h.includes('..') || h.split('.').some(label => !label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label))))) fail('invalidHost', 'invalid host');
  return h;
}
function hostPattern(value) {
  if (typeof value !== 'string' || !value || value.length > 253 || !/^[a-zA-Z0-9.*-]+$/.test(value) || value.includes('..')) fail('wildcardChars', 'host wildcard supports ASCII letters, digits, dots, hyphens and * only');
  const pattern = value.toLowerCase().replace(/\.$/, '');
  if (!pattern || pattern.split('.').some(label => !label || label.length > 63)) fail('badWildcard', 'invalid host wildcard; use ASCII labels and *');
  return pattern;
}
function isIp(host) { return host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host); }
function validPath(path) {
  // Backslash, percent escapes, query/fragment and dot segments have divergent
  // routing interpretations across intermediaries. Refuse rather than guess.
  if (typeof path !== 'string' || !path || path.length > POLICY_LIMITS.value || !path.startsWith('/') || /[\\%?#\s\x00-\x1f\x7f]/u.test(path) || path.split('/').some(p => p === '.' || p === '..')) return false;
  try { return new URL(`http://policy.invalid${path}`).pathname === path; } catch { return false; }
}
function checkLeaf(n) {
  if (!keys(n, ['type','field','operator','value'])) fail('unknownField', 'unknown condition field');
  const ops = { host:['exact','domain','subdomain','wildcard'], path:['exact','directory','prefix'], method:['exact'], protocol:['exact'], port:['exact'] };
  if (!Object.hasOwn(ops,n.field) || !ops[n.field].includes(n.operator)) fail('invalidField', 'invalid field or operator');
  if (n.field === 'port') { if (!Number.isInteger(n.value) || n.value < 1 || n.value > 65535) fail('badPort', 'port must be between 1 and 65535'); return; }
  if (typeof n.value !== 'string' || !n.value || n.value.length > POLICY_LIMITS.value) fail('missingValue', 'condition value is required');
  if (n.field === 'host') {
    const host = n.operator === 'wildcard' ? hostPattern(n.value) : normalizeHost(n.value);
    if ((n.operator === 'domain' || n.operator === 'subdomain') && isIp(host)) fail('domainRequired', 'domain matching requires a domain name');
  }
  if (n.field === 'path' && !validPath(n.value)) fail('invalidPath', 'path must be an absolute URL path without encoding, backslashes, dot segments, spaces, query or fragment');
  if (n.field === 'method' && !token.test(n.value)) fail('badMethod', 'invalid HTTP method');
  if (n.field === 'protocol' && !['http','https'].includes(n.value)) fail('badProtocol', 'protocol must be http or https');
}
export function validatePolicy(policy) {
  if (!object(policy) || !keys(policy,['defaultAction','rules']) || !['allow','deny'].includes(policy.defaultAction) || !Array.isArray(policy.rules) || policy.rules.length > POLICY_LIMITS.rules) fail('badPolicy', 'invalid policy');
  let count = 0;
  function visit(n, depth) {
    if (++count > POLICY_LIMITS.nodes || !object(n)) fail('badConditions', 'too many or invalid conditions');
    if (n.type === 'condition') { checkLeaf(n); return; }
    if (n.type !== 'group' || depth > POLICY_LIMITS.depth || !keys(n,['type','operator','children']) || !['and','or'].includes(n.operator) || !Array.isArray(n.children) || n.children.length < 1 || n.children.length > POLICY_LIMITS.children) fail('badGroup', 'invalid condition group');
    for (const child of n.children) visit(child, depth + 1);
  }
  for (const r of policy.rules) {
    if (!object(r) || !keys(r,['name','action','condition']) || !['allow','deny'].includes(r.action) || r.condition?.type !== 'group' || (r.name !== undefined && (typeof r.name !== 'string' || !r.name.trim() || r.name.length > POLICY_LIMITS.name))) fail('badRule', 'invalid rule');
    visit(r.condition,1);
  }
}
export function compilePolicy(policy) {
  validatePolicy(policy);
  let hasPath = false;
  function compile(node) {
    if (node.type === 'group') return { ...node, children: node.children.map(compile) };
    if (node.field === 'path') {
      hasPath = true;
      if (node.operator === 'directory' && node.value !== '/') return { ...node, value:node.value.replace(/\/$/, '') };
    }
    if (node.field === 'host') return { ...node, value: node.operator === 'wildcard' ? hostPattern(node.value) : normalizeHost(node.value) };
    return { ...node };
  }
  return { defaultAction:policy.defaultAction, rules:policy.rules.map(r => ({ ...r, condition:compile(r.condition) })), hasPath };
}
function wildcard(value, pattern) {
  let i=0,j=0,star=-1,retry=0;
  while (i<value.length) {
    if (j<pattern.length && pattern[j]===value[i]) { i++; j++; }
    else if (pattern[j]==='*') { star=j++; retry=i; }
    else if (star!==-1) { j=star+1; i=++retry; }
    else return false;
  }
  while (pattern[j]==='*') j++;
  return j===pattern.length;
}
function matches(node, fields) {
  if (node.type === 'group') return node.operator === 'and' ? node.children.every(x=>matches(x,fields)) : node.children.some(x=>matches(x,fields));
  const actual=fields[node.field], value=node.value;
  if (node.operator==='exact') return actual===value;
  if (node.operator==='domain') return actual===value || actual.endsWith(`.${value}`);
  if (node.operator==='subdomain') return actual.endsWith(`.${value}`);
  if (node.operator==='wildcard') return wildcard(actual,value);
  if (node.operator==='prefix') return actual.startsWith(value);
  if (node.operator==='directory') return value === '/' || actual === value || actual.startsWith(`${value.replace(/\/$/,'')}/`);
  return false;
}
export function evaluatePolicy(compiled, request) {
  try {
    if (!object(request) || typeof request.url !== 'string' || typeof request.method !== 'string' || !token.test(request.method)) throw new Error('invalid request');
    // Inspect before URL parsing: URL itself resolves dot segments and backslashes.
    const raw = /^https?:\/\/[^/?#\\]+([^?#]*)/i.exec(request.url);
    if (!raw) throw new Error('invalid URL');
    if (compiled.hasPath && !validPath(raw[1] || '/')) throw new Error('ambiguous path');
    const url = new URL(request.url);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid URL');
    const fields = {host:normalizeHost(url.hostname), path:url.pathname, method:request.method, protocol:url.protocol.slice(0,-1), port:Number(url.port || (url.protocol==='https:' ? 443 : 80))};
    for (let i=0;i<compiled.rules.length;i++) if (matches(compiled.rules[i].condition,fields)) return {action:compiled.rules[i].action,reason:'rule',ruleIndex:i};
    return {action:compiled.defaultAction,reason:'default'};
  } catch { return {action:'deny',reason:'invalid-request'}; }
}
