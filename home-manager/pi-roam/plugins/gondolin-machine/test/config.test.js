import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vmOptions } from '../src/config.js';

test('safe and local options, without remote native config', () => {
  const result = vmOptions({ piEnvPath: '/tmp/pi-env' });
  assert.equal(result.sandbox.netEnabled, true);
  assert.equal(result.cpus, 2);
  assert.equal(result.native, undefined);
  assert.throws(() => vmOptions({piEnvPath:'/x', native: { remote: true }}), /unknown/);
});
test('options map and validate', () => {
  const result = vmOptions({ piEnvPath:'/x', memory:'2G', cpus:4, vmm:'qemu', image:'alpine-base:latest', rootfs:{mode:'cow', size:'3G'}, env:{LANG:'C'}, mounts:[{host:'/tmp', guest:'/workspace', readOnly:true}], startTimeoutMs:1000 });
  assert.equal(result.sandbox.imagePath,'alpine-base:latest');
  assert.equal(result.sandbox.netEnabled,true);
  assert.equal(result.vfs.mounts['/workspace'].constructor.name,'ReadonlyProvider');
  assert.equal(result.rootfs.mode,'cow');
  for (const bad of [{cpus:0},{memory:'0G'},{vmm:'bad'},{rootfs:{mode:'persistent'}},{mounts:[{host:'relative',guest:'/work'}]},{mounts:[{host:'/tmp',guest:'/'}]},{env:{'BAD=NAME':'x'}},{startTimeoutMs:0}]) assert.throws(() => vmOptions({piEnvPath:'/x',...bad}));
});

const leaf = (field, operator, value) => ({ type:'condition', field, operator, value });
const group = (...children) => ({ type:'group', operator:'and', children });
const rule = (action, ...children) => ({ action, condition:group(...children) });
const hooks = networkPolicy => vmOptions({piEnvPath:'/x', networkPolicy}).httpHooks;
const request = url => new Request(url);

test('defaults deny and first matching rule decides', async () => {
  const defaults = vmOptions({piEnvPath:'/x'}).httpHooks;
  assert.equal(await defaults.isRequestAllowed(request('https://example.com/')), false);
  const h = hooks({defaultAction:'deny', rules:[rule('deny', leaf('path','prefix','/private')), rule('allow', leaf('host','subdomain','example.com'))]});
  assert.equal(await h.isRequestAllowed(request('https://api.example.com/public')), true);
  assert.equal(await h.isRequestAllowed(request('https://api.example.com/private/a')), false);
  assert.equal(await h.isRequestAllowed(request('https://example.com/')), false);
  // Redirect destinations are evaluated independently, not inherited from the first URL.
  assert.equal(await h.isRequestAllowed(request('https://elsewhere.test/')), false);
});

test('operators, nested groups, protocol and effective ports', async () => {
  const any = {type:'group', operator:'or', children:[leaf('path','exact','/a'), leaf('path','prefix','/open')]};
  const h = hooks({defaultAction:'deny', rules:[rule('allow', leaf('host','wildcard','*.example.com'), leaf('method','exact','GET'), leaf('protocol','exact','https'), leaf('port','exact',443), any)]});
  assert.equal(await h.isRequestAllowed(request('https://api.example.com/a')), true);
  assert.equal(await h.isRequestAllowed(request('https://api.example.com/open/x')), true);
  assert.equal(await h.isRequestAllowed(request('https://apiXexample.com/a')), false);
  assert.equal(await h.isRequestAllowed(request('http://api.example.com/a')), false);
  assert.equal(await h.isRequestAllowed(request('https://api.example.com:8443/a')), false);
  const http = hooks({defaultAction:'deny', rules:[rule('allow', leaf('port','exact',80))]});
  assert.equal(await http.isRequestAllowed(request('http://example.com/')), true);
});

test('internal IP blocking remains enabled even when policy allows', async () => {
  const h = hooks({defaultAction:'allow', rules:[]});
  assert.equal(await h.isIpAllowed({hostname:'example.com', ip:'127.0.0.1', family:4, port:443, protocol:'https'}), false);
  assert.equal(await h.isIpAllowed({hostname:'example.com', ip:'8.8.8.8', family:4, port:443, protocol:'https'}), true);
});

test('invalid policy rejected and validated policy cannot be mutated', async () => {
  for (const policy of [null, {}, {defaultAction:'allow', rules:[rule('allow', leaf('host','prefix','x'))]}, {defaultAction:'allow', rules:[rule('allow')]}, {defaultAction:'allow', rules:[rule('allow', leaf('port','exact',''))]}, {defaultAction:'allow', rules:[rule('allow', leaf('host','exact','x'.repeat(4097)))]}, {defaultAction:'allow', rules:Array(257).fill(rule('allow', leaf('host','exact','x')))}, {defaultAction:'allow', rules:[rule('allow', ...Array(33).fill(leaf('host','exact','x')))]}, {defaultAction:'allow', rules:[{action:'allow', condition:group(group(group(group(group(leaf('host','exact','x'))))))}]}]) assert.throws(() => hooks(policy), /[Nn]etwork policy/);
  assert.throws(() => vmOptions({piEnvPath:'/x', allowedHosts:['*']}), /unknown/);
  assert.throws(() => vmOptions({piEnvPath:'/x', networkEnabled:true}), /unknown/);
  const policy = {defaultAction:'deny', rules:[]};
  const h = hooks(policy);
  policy.defaultAction = 'allow';
  assert.equal(await h.isRequestAllowed(request('https://example.com/')), false);
});
