import { test } from "node:test";
import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { machineCall } from "../plugins/changes/machine.ts";
import { snapshotVersion } from "../plugins/changes/version.ts";
import { pageLines } from "../plugins/changes/lines.ts";
import { remote } from "./review-machines/remote.mjs";

for (const [mode, enabled] of Object.entries({
	ssh: process.env.TEST_REVIEW_SSH_IMAGE,
	docker: process.env.TEST_REVIEW_IMAGE,
	gondolin: process.env.TEST_REVIEW_GIT_IMAGE,
})) {
	test(
		`${mode}: compare HEAD with tracked changes without modifying the index`,
		{ skip: !enabled, timeout: 480000 },
		async (t) => {
			const fixture = await remote(t, mode);
			const host = fixture.testHost();
			const { root, folder, base, index } = await fixture.seed();
			const latest = (args) => machineCall(host, root, "", { kind: "latest", folder, ...args }, ctx);
			const listing = await latest({ observe: true, comparison: "tracked" });
			assert.notEqual(listing.head, base);
			assert.deepEqual(
				listing.files.map((f) => f.path),
				["src/added", "src/removed", "src/tracked"],
			);
			const { preview } = await latest({ path: "src/tracked" });
			assert.equal(preview.before.text, "committed");
			assert.equal(preview.current.text, "working");
			assert.deepEqual(listing.files[2].version, snapshotVersion(preview.current));
			assert.equal((await latest({ path: "src/removed" })).preview.current.kind, "deleted");
			assert.equal((await latest({ comparison: "tracked", path: "src/untracked" })).preview, undefined);
			assert.equal((await latest({ path: "src/untracked" })).preview.current.text, "excluded");
			assert.equal((await latest({ comparison: "staged", path: "src/tracked" })).preview.current.text, "staged");
			let after = "";
			const result = await host.env.exec(
				["node", "-e", `process.stdout.write(require('node:fs').readFileSync('.git/index').toString('base64'))`],
				{
					cwd: root,
					onOutput(data, _, info) {
						if (info.stream === "stdout") after += data;
					},
				},
				ctx,
			);
			assert.ok(result.ok && result.value.exitCode === 0);
			assert.equal(after, index);
		},
	);
}

test("line comparison reproduces both sides without normalizing CRLF or missing final newline", () => {
	for (const a of ["", "one\n", "one", "\r\n", "x\ny\nz\n", "a\n".repeat(1100)])
		for (const b of ["", "one", "\n", "x\nz\n", "b\n".repeat(1100)]) {
			const file = (text) => ({ kind: "file", text, executable: false });
			const count = (text) => text.split("\n").length - Number(text.endsWith("\n"));
			const ops = "-".repeat(count(a)) + "+".repeat(count(b));
			const rows = pageLines({ before: file(a), current: file(b), ops });
			assert.equal(
				rows
					.filter((r) => r.change !== "add")
					.map((r) => r.text)
					.join(""),
				a,
			);
			assert.equal(
				rows
					.filter((r) => r.change !== "remove")
					.map((r) => r.text)
					.join(""),
				b,
			);
		}
});

test("a long run of short additions flushes before the next context line", () => {
	const count = 200_000;
	const rows = pageLines({
		before: { kind: "file", text: "end\n", executable: false },
		current: { kind: "file", text: "\n".repeat(count) + "end\n", executable: false },
		ops: "+".repeat(count) + "=",
	});
	assert.equal(rows.length, count + 1);
	assert.deepEqual(rows[count - 1], { change: "add", text: "\n" });
	assert.deepEqual(rows[count], { change: "same", text: "end\n" });
});
