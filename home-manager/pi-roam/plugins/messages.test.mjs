// Run from this checkout after `npm ci` in studio/. Standalone plugins are
// installed independently, so resolve every catalog against the same SDK.
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";

const sdk = "@earendil-works/pi-roam/v1";
const root = import.meta.dirname;
const studio = new URL("./studio/package.json", import.meta.url);
const ts = createRequire(studio)("typescript");
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== sdk) return next(specifier, context);
    return next(specifier, { ...context, parentURL: studio.href });
  },
});
const { createLanguage } = await import(sdk);
const japanese = createLanguage("ja", { catalogs: new Map(), own: new Map(), locales: [] }, assert.fail);

function checkCatalog(messages) {
  const [first] = messages.translations;
  assert.equal(first.locale, "en");
  const en = first.messages;
  const ja = messages.translations.find(({ locale }) => locale === "ja")?.messages;
  assert.ok(ja, "missing Japanese catalog");
  assert.deepEqual(Object.keys(ja).sort(), Object.keys(en).sort());
  const t = messages.in(japanese);
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof ja[key], typeof value, key);
    // TypeScript checks argument types but allows callbacks to drop trailing arguments.
    if (typeof value === "function") assert.equal(ja[key].length, value.length, key);
    const args = typeof value === "function" ? Array(value.length).fill(2) : [];
    const expected = typeof value === "function" ? ja[key](...args) : ja[key];
    assert.ok(expected.trim(), key);
    assert.ok(messages(key, ...args).trim(), key);
    assert.equal(t.render(messages.message(key, ...args)), expected, key);
  }
}

const manifests = globSync(["*/plugin.json", "studio/plugins/*/plugin.json"], { cwd: root });
const folders = [...manifests.map(dirname), "studio/review-sdk"];

test("catalog parameter types match the English declarations", () => {
  const files = folders.map((folder) => join(root, folder, "messages.ts"));
  const options = {
    module: ts.ModuleKind.NodeNext, strict: true, skipLibCheck: true,
    allowImportingTsExtensions: true, noEmit: true, types: [],
  };
  const api = ts.resolveModuleName(sdk, join(root, "studio/package.json"), options, ts.sys).resolvedModule;
  const program = ts.createProgram(files, { ...options, paths: { [sdk]: [api.resolvedFileName] } });
  for (const file of files) {
    const source = program.getSourceFile(file);
    const errors = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)];
    assert.deepEqual(errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n")), [], file);
  }
});

test("UI labels and readable JSX text come from catalogs", () => {
  const literals = [];
  const fixed = new Set(["Docker", "Podman", "Apple container", "QEMU", "krun", "Firecracker", "HTTP", "HTTPS", "L"]);
  const views = globSync(folders.map((folder) => `${folder}/**/*.tsx`), {
    cwd: root,
    exclude: ["**/node_modules/**", "**/test/**", "**/tests/**", "**/generated/**"],
  });
  assert.ok(views.length, "no plugin views found");
  for (const path of views) {
    const source = ts.createSourceFile(path, readFileSync(join(root, path), "utf8"), ts.ScriptTarget.Latest);
    function visit(node) {
      let text = ts.isJsxText(node) ? node.text.trim() : "";
      if (ts.isJsxAttribute(node) && /^(aria-label|label|title|placeholder)$/.test(node.name.text)) {
        const value = node.initializer;
        const literal = value && ts.isJsxExpression(value) ? value.expression : value;
        if (literal && ts.isStringLiteralLike(literal)) text = literal.text;
      }
      if (/\p{L}/u.test(text) && !fixed.has(text)) literals.push(`${path}: ${text}`);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(literals, []);
});

for (const path of manifests) {
  const { name } = JSON.parse(readFileSync(join(root, path), "utf8"));
  test(`${name}: English and Japanese UI and plugin metadata`, async () => {
    const { messages, pluginTexts } = await import(join(root, dirname(path), "messages.ts"));
    assert.equal(messages.namespace, name);
    checkCatalog(messages);
    const text = pluginTexts.find(({ locale }) => locale === "ja")?.plugins[name];
    assert.ok(text?.title.trim() && text.description.trim());
  });
}

test("shared review controls: English and Japanese UI", async () => {
  checkCatalog((await import("./studio/review-sdk/messages.ts")).messages);
});
