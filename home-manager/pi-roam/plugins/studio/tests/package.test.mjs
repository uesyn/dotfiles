import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const json = (file) => JSON.parse(readFileSync(join(root, file), "utf8"));

test("the archive includes each plugin, SDK entry point and local PDF decoder", () => {
  const [archive] = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--offline", "--ignore-scripts", "--json"], { cwd: root }),
  );
  const paths = new Set(archive.files.map(({ path }) => path));
  for (const file of ["LICENSE", "NOTICE", "provenance.json"]) {
    const path = `plugins/studio/${file}`;
    assert.ok(paths.has(path), path);
    assert.deepEqual(
      readFileSync(join(root, path)),
      readFileSync(join(root, "node_modules/@earendil-works/elanor-icons-react/dist", file)),
      path,
    );
  }
  const pkg = json("package.json");
  // pi:plugins: share source at the repository root, never import a sibling plugin's files.
  const owner = (path) => pkg.chord.plugins.find((dir) => path.startsWith(`${dir}/`));
  for (const path of paths) {
    if (!/\.tsx?$/.test(path)) continue;
    const source = readFileSync(join(root, path), "utf8");
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const target = owner(posix.join(posix.dirname(path), fileName));
      if (target) assert.equal(owner(path), target, `${path} imports ${fileName}`);
    }
  }
  const names = new Set();
  for (const dir of pkg.chord.plugins) {
    const file = `${dir}/plugin.json`;
    assert.ok(paths.has(file), file);
    const { name } = json(file);
    assert.equal(name, `uesyn.${dir.split("/").at(-1)}`);
    names.add(name);
  }
  assert.equal(names.size, 7);
  for (const path of Object.values(pkg.exports)) assert.ok(paths.has(path.slice(2)), path);
  for (const file of ["pdf.mjs", "pdf.worker.mjs", "jbig2.mjs", "openjpeg.mjs", "LICENSE"]) {
    assert.ok(paths.has(`review-sdk/generated/${file}`), file);
  }
  for (const path of paths) assert.doesNotMatch(path, /(^|\/)(tests?|node_modules)\//);
});

test("only Studio, Explorer and Review require other suite plugins", () => {
  const manifests = json("package.json").chord.plugins.map((dir) => json(`${dir}/plugin.json`));
  const companions = manifests.map(({ name }) => name).filter((name) => name !== "uesyn.studio");
  for (const { name, requires } of manifests) {
    // Optional contributions (e.g. Threads annotations) must not force their host on.
    const expected = name === "uesyn.studio" ? companions : ["uesyn.changes", "uesyn.explorer"].includes(name) ? ["uesyn.viewers"] : [];
    assert.deepEqual(new Set(requires.filter((id) => id.startsWith("uesyn."))), new Set(expected), name);
  }
});
