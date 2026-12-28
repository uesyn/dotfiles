import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/pi-roam/v1';
import { BROWSER_SKIP, DESKTOP, openPage, owner, ids, thingsStore } from '@earendil-works/pi-roam/v1/testing';
import { DEFAULT_CONFIG, GondolinMachine } from '../contract.ts';
const ROOT = fileURLToPath(new URL('../', import.meta.url));
it('opens the Gondolin settings page in Chromium', { skip: BROWSER_SKIP, timeout: 180000 }, async () => {
 const copy = await mkdtemp(join(tmpdir(), 'gondolin-browser-'));
 await cp(ROOT, copy, {recursive:true, filter:path=> !['node_modules','.git'].includes(basename(path))});
 await mkdir(join(copy,'node_modules','@earendil-works'),{recursive:true});
 const scoped=join(ROOT,'node_modules','@earendil-works');
 for(const name of await readdir(scoped)) if(name==='gondolin'||name.startsWith('gondolin-')) await cp(join(scoped,name),join(copy,'node_modules','@earendil-works',name),{recursive:true});
 for(const name of ['cbor2','@cto.af']) await cp(join(ROOT,'node_modules',name),join(copy,'node_modules',name),{recursive:true});
 let page: Awaited<ReturnType<typeof openPage>> | undefined;
 try {
  page = await openPage({plugins:[copy], as:owner, viewport:DESKTOP},context);
  const things=await thingsStore(page.server.host,context);
  const machine=await things.make({kind:GondolinMachine.name,name:'Browser test Gondolin',workspace:things.pi,input:DEFAULT_CONFIG,by:{kind:'plugin',plugin:ids.plugin('uesyn.gondolin-machine')}},context);
  await page.open(`/at/w/${things.pi}/t/${machine}/settings`);
  const waitFor = (expression: string) => page!.browser.wait(expression);
  await waitFor('document.body.innerText.includes("Start VM") && document.body.innerText.includes("Shared folders")');
  await page.browser.screenshot('/tmp/gondolin-browser-settings.png');
  const clickText = async (label:string) => {
    const found = await page!.browser.evaluate<boolean>(`(() => {const e = [...document.querySelectorAll('button')].find(x=>x.textContent.trim() === ${JSON.stringify(label)}); if (!e || e.disabled) return false; e.click(); return true})()`);
    assert.equal(found, true, `enabled button not found: ${label}`);
  };
  await clickText('Add rule');
  await waitFor('document.body.innerText.includes("Rule 1") && document.body.innerText.includes("Add group")');
  await clickText('Add group');
  await waitFor('document.body.innerText.includes("Group 2")');
  await clickText('Discard changes');
  await waitFor('document.body.innerText.includes("No rules.")');
  const setUrl = await page.browser.evaluate<boolean>(`(() => {
    const input = document.querySelector('section[aria-label="Test network policy"] input[type="url"]');
    if (!input) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'https://example.com/');
    input.dispatchEvent(new Event('input', {bubbles:true}));
    return true;
  })()`);
  assert.equal(setUrl, true);
  await clickText('Evaluate');
  await waitFor('document.body.innerText.includes("No rule matched; default action applied.")');
  await clickText('Add shared folder');
  await waitFor('document.body.innerText.includes("Host folder")');
  await page.browser.screenshot('/tmp/gondolin-browser-add-folder.png');
  await clickText('Discard changes');
  await waitFor('document.body.innerText.includes("No host folders shared")');
  assert.match(await page.browser.evaluate<string>('document.body.innerText'), /Stopped\. Settings can be changed/);
  assert.deepEqual(page.browser.errors, []);
 } finally {await page?.close(context); await rm(copy,{recursive:true,force:true})}
});
