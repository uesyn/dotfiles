// Produce a browser-only copy of the pinned PDF.js dependency, never edit the
// installed package. Pi plugin facets accept static imports, not import.meta.url
// or dynamic loaders. Bind the worker and both JS image decoders locally.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const src = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const out = join(import.meta.dirname, "generated");
mkdirSync(out, { recursive: true });
// Ship only the decoders the worker actually imports, not a runtime node_modules tree.
copyFileSync(join(src, "LICENSE"), join(out, "LICENSE"));
const wasm = join(src, "wasm");
for (const file of readdirSync(wasm)) {
	if (file.startsWith("LICENSE")) copyFileSync(join(wasm, file), join(out, file));
}
for (const name of ["jbig2", "openjpeg"]) {
	copyFileSync(join(wasm, `${name}_nowasm_fallback.js`), join(out, `${name}.mjs`));
}
function build(file, changes) {
	let code = readFileSync(join(src, "build", file), "utf8").replaceAll("import.meta.url", '""');
	for (const [expression, replacement] of changes) {
		const count = code.split(expression).length - 1;
		if (count !== 1) throw new Error(`Check the PDF.js version: expected one ${expression}, found ${count}`);
		code = code.replace(expression, replacement);
	}
	// The browser bundle also contains a quoted CDN worker template; it is not a module import.
	if (/\bimport\s*\(/.test(code.replace(/`await import\(.*?`/g, "")))
		throw new Error(`Unexpected dynamic loader in ${file}; review the pinned PDF.js build.`);
	writeFileSync(join(out, file), code);
}
build("pdf.mjs", [
	// In this release _pumpOperatorList marks a failed stream as a final chunk.
	// After displayReady has resolved, its reject is a no-op and render() would
	// succeed with missing content even with stopAtErrors. Preserve the cause.
	[
		"intentState.operatorList.lastChunk = true;",
		`intentState.operatorList.renderFailure = reason;
          intentState.operatorList.lastChunk = true;`,
	],
	[
		"const complete = error => {\n      intentState.renderTasks.delete(internalRenderTask);",
		`const complete = error => {
      error ||= intentState.operatorList?.renderFailure;
      intentState.renderTasks.delete(internalRenderTask);`,
	],
	["globalThis.pdfjsLib =", "const pdfjsLib ="],
	["globalThis.pdfjsWorker?.WorkerMessageHandler || null", "WorkerMessageHandler"],
	[/const worker = await import\([^)]*this\.workerSrc\);/, "const worker = { WorkerMessageHandler };"],
	["class PDFWorker {", 'import { WorkerMessageHandler } from "./pdf.worker.mjs";\nclass PDFWorker {'],
]);
build("pdf.worker.mjs", [
	["globalThis.pdfjsWorker =", "const pdfjsWorker ="],
	[
		"class WasmImage {",
		`import * as jbig2JS from "./jbig2.mjs";
 import * as openjpegJS from "./openjpeg.mjs";
 class WasmImage {`,
	],
	[
		/await import\([^)]*this\._noWasmFilename[^)]*\)/,
		'this._noWasmFilename.startsWith("jbig2") ? jbig2JS : openjpegJS',
	],
]);
writeFileSync(join(out, "pdf.d.mts"), 'export { getDocument } from "pdfjs-dist";\n');
