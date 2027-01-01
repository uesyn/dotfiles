import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createLanguage } from '@earendil-works/pi-roam/v1';
import { messages } from '../messages.ts';

// Pi Roam itself depends on esbuild; resolve it from Pi Roam even if npm nests dependencies.
const { build } = createRequire(import.meta.resolve('@earendil-works/pi-roam/v1/testing'))('esbuild');
// Transpile the page module, but keep dependencies external. No browser or running Pi is needed.
const root = fileURLToPath(new URL('../', import.meta.url));
const out = `${root}.ui-test-${randomUUID()}.mjs`;
let ui;
// Host registry components require a page. Render their supplied content, not Pi's chrome.
const hostRows = { name:'host-rows', setup(builder) {
 builder.onResolve({filter:/^@earendil-works\/pi-roam\/v1\/web$/}, args =>
  args.namespace === 'rows' ? {path:args.path, external:true} : {path:args.path, namespace:'rows'});
 builder.onLoad({filter:/.*/, namespace:'rows'}, () => ({resolveDir:root, loader:'jsx', contents:`
  export * from '@earendil-works/pi-roam/v1/web';
  export const RowList = ({children}) => children;
  export const pickRows = new Map();
  export const PickRow = ({label, options, value, onPick}) => {
   pickRows.set(value, onPick);
   return <>{label}{options.find(o=>o.value===value)?.label}</>;
  };
  export const CheckRow = ({label}) => label;
  export const ConfirmSheet = ({title,text,children,act}) => <>{title}{text}{children}{act}</>;
 `}));
}};
try {
 const contents = `export * from './web.tsx'; export { pickRows } from '@earendil-works/pi-roam/v1/web';`;
 await build({ plugins:[hostRows], stdin:{contents, resolveDir:root}, outfile: out, bundle: true, packages: 'external', platform: 'node', format: 'esm', jsx: 'automatic', logLevel: 'silent' });
 ui = await import(pathToFileURL(out));
} finally { await rm(out, { force: true }); await rm(out.replace(/\.mjs$/, ".css"), { force: true }); }
const { configOf, draftOf, errorOf, Fields, LifecycleControls, SavedSummary, settingsEnabled, previewDecision } = ui;
const base = { memory: '1G', cpus: 2, networkPolicy: {defaultAction:'deny', rules:[]} };

test('structured mounts preserve permissions and reject invalid or duplicate paths', () => {
 const draft = draftOf(base);
 draft.mounts = [{id: 1, host: '/data/project', guest: '/workspace', readOnly: true}];
 assert.deepEqual(configOf(draft).mounts, [{host:'/data/project',guest:'/workspace',readOnly:true}]);
 draft.mounts[0].readOnly = false; assert.equal(configOf(draft).mounts[0].readOnly, false);
 draft.mounts[0].host = 'relative'; assert.match(errorOf(draft), /absolute/); assert.equal(configOf(draft), undefined);
 draft.mounts[0].host = '/tmp/project'; draft.mounts[0].guest = '/workspace/../outside'; assert.match(errorOf(draft), /normalized/);
 draft.mounts[0].guest = '/workspace'; draft.mounts.push({id:2,host:'/tmp/other',guest:'/workspace',readOnly:true}); assert.match(errorOf(draft), /only once/);
});

test('structured environment preserves values and rejects duplicate or invalid names', () => {
 const draft = draftOf({...base, env:{LANG:'C', EMPTY:''}, rootfs:{mode:'cow', size:'3G'}});
 assert.deepEqual(configOf(draft).env, {LANG:'C',EMPTY:''});
 assert.deepEqual(configOf(draft).rootfs, {mode:'cow',size:'3G'});
 draft.env.push({id:3,name:'LANG',value:'new'}); assert.match(errorOf(draft), /unique/);
 draft.env.pop(); draft.env[0].name = 'BAD-NAME'; assert.match(errorOf(draft), /names must/);
});


test('mount controls and collapsed advanced section are rendered without JSON inputs', () => {
 const draft = draftOf({...base, mounts:[{host:'/host',guest:'/workspace',readOnly:true}]});
 const html = renderToStaticMarkup(createElement(Fields, {draft, setDraft:()=>{}, disabled:false}));
 assert.match(html, /Host folder/); assert.match(html, /VM folder/); assert.match(html, /Read-only/);
 assert.match(html, /<details(?:\s|>)/); assert.match(html, /Advanced settings/);
 assert.match(html, /affect the host directly/); assert.doesNotMatch(html, /JSON array/);
});


test('settings can be edited only while stopped with permission and no pending operation', () => {
 for (const state of [undefined, 'starting', 'running', 'stopping', 'error']) assert.equal(settingsEnabled(state, true, false), false);
 assert.equal(settingsEnabled('stopped', true, false), true);
 assert.equal(settingsEnabled('stopped', false, false), false);
 assert.equal(settingsEnabled('stopped', true, true), false);
});

test('lifecycle controls distinguish start, stop confirmation and error', () => {
 const props = {pending:false, canEdit:true, dirty:false, confirming:false, mounts:[], onStart(){}, onAskStop(){}, onCancelStop(){}, onStop(){}};
 const html = state => renderToStaticMarkup(createElement(LifecycleControls, {...props,state}));
 assert.match(html('stopped'), /Start VM/); assert.match(html('stopped'), /will not start until you start it/);
 assert.doesNotMatch(html('stopped'), /Stop VM/);
 assert.match(html('running'), /Stop VM/); assert.match(html('running'), /Stop the VM before changing/);
 const confirm = renderToStaticMarkup(createElement(LifecycleControls, {...props,state:'running',confirming:true}));
 assert.match(confirm, /disconnects sessions/); assert.match(confirm, /may be lost/);
 assert.match(html('error'), /status is uncertain/); assert.doesNotMatch(html('error'), /Start VM|Stop VM/);
 assert.match(html('starting'), /Settings cannot be changed/); assert.match(html('stopping'), /Settings cannot be changed/);
 const dirty = renderToStaticMarkup(createElement(LifecycleControls, {...props,state:'stopped',dirty:true}));
 assert.match(dirty, /Save your settings before starting/); assert.match(dirty, /disabled/);
});


test('stop confirmation clearly explains no mounted folders', () => {
 const props = { state:'running', pending:false, canEdit:true, dirty:false, confirming:true, mounts:[], onStart(){}, onAskStop(){}, onCancelStop(){}, onStop(){} };
 const html = renderToStaticMarkup(createElement(LifecycleControls, props));
 assert.match(html, /No host folders are mounted/);
 assert.match(html, /not saved automatically/);
 assert.match(html, /may be lost/);
 assert.match(html, /Stop VM/);
});

test('stop confirmation shows configured mappings and permissions', () => {
 const mounts = [{host:'/host/writable', guest:'/workspace', readOnly:false}, {host:'/host/reference', guest:'/reference',readOnly:true}];
 const props = { state:'running', pending:false, canEdit:true, dirty:false, confirming:true, mounts, onStart(){}, onAskStop(){}, onCancelStop(){}, onStop(){} };
 const html = renderToStaticMarkup(createElement(LifecycleControls, props));
 for (const value of ['/host/writable','/workspace','/host/reference','/reference','read-only','read/write']) assert.ok(html.includes(value));
 assert.match(html, /not a backup/); assert.match(html, /including deletions/);
 assert.doesNotMatch(html, /No host folders are mounted/);
});


test('running view summarizes resources and actual mounted folders without editable fields', () => {
 const html = renderToStaticMarkup(createElement(SavedSummary, {config:{...base, mounts:[{host:'/host/source',guest:'/workspace',readOnly:false}]}}));
 assert.match(html,/Current configuration/); assert.match(html,/1G/); assert.match(html,/default deny/);
 assert.match(html,/Shared folders/); assert.match(html,/\/workspace/); assert.match(html,/\/host\/source/); assert.match(html,/Read\/write/);
 assert.doesNotMatch(html,/Add rule|Move rule|Remove rule/); assert.match(html,/Test policy/);
});


test('network policy round trips nested rules and validates groups', () => {
 const condition = {type:'condition',field:'host',operator:'domain',value:'example.com'};
 const group = {type:'group',operator:'and',children:[condition,{type:'group',operator:'or',children:[{type:'condition',field:'path',operator:'prefix',value:'/api'}]}]};
 const policy = {defaultAction:'deny',rules:[{action:'allow',condition:group}]};
 const draft = draftOf({...base, networkPolicy:policy});
 assert.deepEqual(configOf(draft).networkPolicy, policy);
 draft.networkPolicy.rules[0].condition.children[0].value = '';
 assert.match(errorOf(draft), /network policy/);
 assert.equal(configOf(draft), undefined);
 draft.networkPolicy.rules[0].condition.children = [];
 assert.match(errorOf(draft), /network policy/);
 assert.equal(configOf(draft), undefined);
});

test('picking an already checked field or custom method leaves the condition intact', () => {
 const children = [
  {type:'condition',field:'port',operator:'exact',value:8080},
  {type:'condition',field:'host',operator:'domain',value:'example.com'},
  {type:'condition',field:'method',operator:'exact',value:'PROPFIND'},
 ];
 const policy = {defaultAction:'deny',rules:[{action:'allow',condition:{type:'group',operator:'and',children}}]};
 const changes = [];
 ui.pickRows.clear();
 renderToStaticMarkup(createElement(ui.NetworkPolicyEditor, {policy, disabled:false, onChange:value=>changes.push(value)}));
 for (const value of ['port', 'host', 'method', 'custom']) ui.pickRows.get(value)(value);
 assert.deepEqual(changes, []);
 ui.pickRows.get('host')('port');
 assert.deepEqual(changes[0].rules[0].condition.children[1], {...children[0],value:443});
 ui.pickRows.get('custom')('GET');
 assert.equal(changes[1].rules[0].condition.children[2].value, 'GET');
});

test('network policy editor explains ordering and exposes nested controls', () => {
 const policy = {defaultAction:'deny',rules:[{action:'allow',condition:{type:'group',operator:'and',children:[{type:'group',operator:'or',children:[{type:'condition',field:'host',operator:'exact',value:'example.com'}]}]}}]};
 const html = renderToStaticMarkup(createElement(Fields, {draft:draftOf({...base,networkPolicy:policy}),setDraft(){},disabled:false}));
 for (const text of ['first matching rule','Default action','Move rule 1 up','Add group','Add condition','example.com']) assert.ok(html.includes(text));
 assert.doesNotMatch(html,/Enable network/);
});


test('saved policy displays every nested rule and includes safe local preview', () => {
 const policy = {defaultAction:'allow',rules:[{name:'Private paths',action:'deny',condition:{type:'group',operator:'and',children:[{type:'condition',field:'host',operator:'domain',value:'example.com'},{type:'group',operator:'or',children:[{type:'condition',field:'path',operator:'directory',value:'/private'},{type:'condition',field:'method',operator:'exact',value:'DELETE'}]}]}}]};
 const html=renderToStaticMarkup(createElement(SavedSummary,{config:{...base,networkPolicy:policy}}));
 for (const text of ['Private paths','Rule 1','DENY','example.com','/private','DELETE','Any — OR','no request is sent','DNS resolution']) assert.ok(html.includes(text), text);
 assert.doesNotMatch(html,/Add rule|Remove rule|Move rule/);
 assert.deepEqual(previewDecision(policy,'https://api.example.com/private','GET'),{action:'deny',reason:'rule',ruleIndex:0});
 assert.deepEqual(previewDecision(policy,'https://api.example.com/public','GET'),{action:'allow',reason:'default'});
 assert.equal(previewDecision(policy,'https://api.example.com/%70rivate','GET').action,'deny');
});

test('unknown and stop_failed states keep editing locked and permit cleanup retry', () => {
 const props={pending:false,canEdit:true,dirty:false,confirming:false,mounts:[],onStart(){},onAskStop(){},onCancelStop(){},onStop(){}};
 for (const state of ['unknown','stop_failed']) {
  assert.equal(settingsEnabled(state,true,false),false);
  const html=renderToStaticMarkup(createElement(LifecycleControls,{...props,state}));
  assert.match(html,/Retry stop/); assert.match(html,/may still be running/); assert.doesNotMatch(html,/Start VM/);
 }
});

test('preview follows Request URL and method normalization and fails closed on invalid input', () => {
 const policy = {defaultAction:'deny',rules:[{action:'allow',condition:{type:'group',operator:'and',children:[{type:'condition',field:'host',operator:'exact',value:'example.com'},{type:'condition',field:'method',operator:'exact',value:'GET'}]}}]};
 assert.equal(previewDecision(policy,'https://EXAMPLE.com./','get').action,'allow');
 assert.equal(previewDecision(policy,'not a url','GET').reason,'invalid-request');
 assert.equal(previewDecision(policy,'https://example.com/','CONNECT').reason,'invalid-request');
});

test('Japanese settings translate nested rules, validation and lifecycle warnings', () => {
 const t = messages.in(createLanguage('ja', {catalogs:new Map(), own:new Map(), locales:[]}, assert.fail));
 const draft = draftOf(base);
 draft.networkPolicy.rules.push({action:'allow', condition:{type:'group', operator:'and', children:[{type:'condition', field:'port', operator:'exact', value:0}]}});
 assert.match(errorOf(draft,t), /ポートは 1〜65535/);
 draft.networkPolicy.rules[0].condition.children[0].value = 443;
 const fields = renderToStaticMarkup(createElement(Fields, {t, draft, setDraft(){}, disabled:false}));
 for (const text of ['ルール 1 を上へ移動','aria-label="共有フォルダー"','placeholder="既定値"']) assert.ok(fields.includes(text), text);
 const confirm = renderToStaticMarkup(createElement(LifecycleControls, {t, state:'running', canEdit:true, confirming:true, mounts:[]}));
 assert.match(confirm, /自動保存されません/);
 assert.match(confirm, /VM を停止/);
});


test('a pristine form follows live settings and an invalid draft keeps its original snapshot', () => {
 const draft = draftOf(base);
 assert.equal(ui.draftChanges(base, draft), undefined);
 draft.memory = '';
 const change = ui.draftChanges(base, draft);
 assert.equal(change.expected, base);
 assert.equal(configOf(change.draft), undefined);
 draft.memory = base.memory;
 assert.equal(ui.draftChanges(change.expected, draft), undefined);
});
