import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePolicy, evaluatePolicy, validatePolicy, POLICY_LIMITS } from '../network/policy.js';
const leaf = (field,operator,value) => ({type:'condition',field,operator,value});
const group = (...children) => ({type:'group',operator:'and',children});
const policy = (condition, action='deny', defaultAction='allow') => ({defaultAction,rules:[{name:'Test rule',action,condition:group(condition)}]});
const decision=(p,url,method='GET')=>evaluatePolicy(compilePolicy(p),{url,method});
test('normalizes DNS names, root dots and IDN, and respects DNS label boundaries',()=>{
  let p=policy(leaf('host','exact','example.com'));
  assert.equal(decision(p,'http://EXAMPLE.COM./').action,'deny');
  assert.equal(decision(p,'http://otherexample.com/').action,'allow');
  p=policy(leaf('host','domain','bücher.example.'));
  for(const host of ['xn--bcher-kva.example','a.xn--bcher-kva.example.']) assert.equal(decision(p,`https://${host}/`).action,'deny');
  p=policy(leaf('host','subdomain','example.com'));
  assert.equal(decision(p,'http://example.com/').action,'allow');
  assert.equal(decision(p,'http://api.example.com/').action,'deny');
  assert.equal(decision(p,'http://fakeexample.com/').action,'allow');
});
test('directory matching has boundaries; ambiguous paths deny regardless of default',()=>{
  const p=policy(leaf('path','directory','/api'));
  for (const path of ['/api','/api/','/api/x']) assert.equal(decision(p,`https://example.com${path}`).action,'deny');
  assert.equal(decision(p,'https://example.com/api-v2').action,'allow');
  for (const path of ['/%61pi','/api%2fusers','/api%252fusers','/api/../public','/api\\users']) assert.equal(decision(p,`https://example.com${path}`).reason,'invalid-request');
  assert.equal(decision(p,'https://example.com/public?query=%2F').action,'allow');
  assert.equal(decision({defaultAction:'allow',rules:[]},'https://example.com/%61pi').action,'allow');
});
test('strict values, total node limit, and results',()=>{
  for (const l of [leaf('host','exact','https://example.com'),leaf('host','exact','[::1]:80'),leaf('host','wildcard','*.bücher.example'),leaf('host','domain','127.0.0.1'),leaf('path','exact','/a%20b'),leaf('protocol','exact','https:'),leaf('port','exact','443'),leaf('port','exact',0),leaf('method','exact','GET POST')]) assert.throws(()=>validatePolicy(policy(l)),/Invalid network policy/);
  const l=leaf('host','exact','example.com');
  assert.throws(()=>validatePolicy({defaultAction:'deny',rules:Array(POLICY_LIMITS.rules).fill({action:'allow',condition:group(l,l,l,l)})}),/too many/);
  assert.deepEqual(decision(policy(l),'https://example.com/'),{action:'deny',reason:'rule',ruleIndex:0});
  assert.deepEqual(decision(policy(l),'https://elsewhere.example/'),{action:'allow',reason:'default'});
  assert.deepEqual(decision(policy(l),'not a URL'),{action:'deny',reason:'invalid-request'});
});
