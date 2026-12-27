import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx, type FolderPath } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Worktrees } from "../contract.ts";

test("project filter and live/archived deletion guards", { timeout: 60000 }, async () => {
	const server = await testServer({ plugins: [join(import.meta.dirname, "..")] }, ctx);
	try {
		const principal = await owner(server, ctx);
		const by = { kind: "person" as const, person: principal.person };
		const db = await thingsStore(server.host, ctx);
		const machine = await server.host.root(
			async (root) => (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
			ctx,
		);
		const folder = join(server.home, "demo") as FolderPath;
		await mkdir(folder);
		const git = (...args: string[]) =>
			execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgSign=false", ...args], {
				cwd: folder,
				encoding: "utf8",
			});
		git("init", "-qb", "main");
		git("commit", "--allow-empty", "-qm", "initial");
		const project = (name: string) =>
			db.makeWorkspace({ workspace: db.pi, kind: Project.name, name, input: { folder }, by }, ctx);
		const workspace = await project("First");
		const other = await project("Second");
		await server.host.root(
			async (r) => {
				const api = await r.get(Worktrees, { workspace, machine });
				const second = await r.get(Worktrees, { workspace: other, machine });
				const read = () => api.inspect({ folder }, r);
				const plain = join(server.home, "plain") as FolderPath;
				await assert.rejects(api.source({ folder: plain }, r));
				await mkdir(plain);
				assert.equal(await api.source({ folder: plain }, r), null);
				const repo = await read();
				assert.equal((await api.source({ folder }, r))?.head, repo.head);
				assert.equal(repo.rows.length, 1);
				const branch = "feature/demo";
				const { folder: root, target } = await api.create(
					{ folder, plan: { root: repo.root, mode: "new", base: "", commit: repo.head, branch } },
					r,
				);
				assert.ok(root.startsWith(`${folder}.worktrees/${workspace}/`));
				assert.deepEqual(target, { root, head: repo.head, branch });
				assert.equal(await api.select({ folder, target }, r), root);
				git("-C", root, "switch", "-q", "--detach");
				await assert.rejects(api.select({ folder: root, target }, r));
				git("-C", root, "switch", "-q", branch);
				assert.equal(await api.select({ folder: root, target }, r), root);
				assert.equal((await second.inspect({ folder }, r)).rows.length, 1);
				await assert.rejects(second.remove({ folder, target }, r));
				const make = () =>
					db.makeWorkspace(
						{
							workspace,
							kind: SessionWorkspace.name,
							name: "Example",
							by,
							input: { location: { kind: "folder", location: { machine, folder: root } } },
						},
						ctx,
					);
				const session = await make();
				const used = async () => (await read()).rows.find((row) => row.root === root)?.inUse;
				assert.equal(await used(), true);
				await assert.rejects(api.remove({ folder, target }, r));
				await db.setArchived({ parent: workspace, workspace: session, archived: true }, ctx);
				assert.equal(await used(), true);
				await assert.rejects(api.remove({ folder, target }, r));
				await db.setArchived({ parent: workspace, workspace: session, archived: false }, ctx);
				const preview = () => api.impact({ folder: root, session }, r);
				const clean = await preview();
				assert.equal(clean.inUse, false);
				assert.equal(clean.mergedInto, "main");
				const otherSession = await make();
				assert.deepEqual((await preview()).sessions, ["Example"]);
				const request = { session, folder: root, main: clean.main, target };
				await assert.rejects(api.deleteWithTree(request, r));
				await db.setArchived({ parent: workspace, workspace: otherSession, archived: true }, ctx);
				assert.deepEqual((await preview()).archives, ["Example"]);
				await assert.rejects(api.deleteWithTree(request, r));
				await db.setArchived({ parent: workspace, workspace: otherSession, archived: false }, ctx);
				await db.removeWorkspace({ parent: workspace, workspace: otherSession }, ctx);
				// A large tracked index must not hit the buffered Git output limit.
				const blob = git("-C", root, "hash-object", "-w", "--stdin").trim();
				const prefix = "a".repeat(200);
				execFileSync("git", ["-C", root, "-c", "core.hooksPath=/dev/null", "update-index", "--index-info"], {
					input: Array.from({ length: 10000 }, (_, i) => `100644 ${blob}\t${prefix}${i}\n`).join(""),
				});
				assert.equal((await preview()).mergedInto, "main");
				git("-C", root, "update-index", "--skip-worktree", `${prefix}9999`);
				await assert.rejects(preview());
				git("-C", root, "update-index", "--no-skip-worktree", `${prefix}9999`);
				await writeFile(join(root, "note"), "one");
				assert.equal(await api.deleteWithTree(request, r), null);
				assert.equal((await read()).rows.length, 1);
				assert.ok(git("branch", "--list", branch).includes(branch));

				// Git -d can veto a branch merged into its recorded base but not HEAD.
				// The session and folder are already gone: report partial success, never use -D.
				git("switch", "-qc", "feature-base");
				git("commit", "--allow-empty", "-qm", "base only");
				const commit = git("rev-parse", "HEAD").trim();
				git("switch", "-q", "main");
				const extra = await api.create(
					{ folder, plan: { mode: "new", base: "feature-base", branch: "child", commit, root: repo.root } },
					r,
				);
				const child = await db.makeWorkspace(
					{
						workspace,
						kind: SessionWorkspace.name,
						name: "Child",
						by,
						input: { location: { kind: "folder", location: { machine, folder: extra.folder } } },
					},
					ctx,
				);
				const args = { session: child, folder: extra.folder };
				const checked = await api.impact(args, r);
				assert.equal(checked.mergedInto, "feature-base");
				const partial = await api.deleteWithTree(
					{
						...args,
						main: checked.main,
						target: checked.target,
						deleteMergedInto: "feature-base",
					},
					r,
				);
				assert.match(partial ?? "", /Session deleted.*Worktree removed/);
				assert.equal((await read()).rows.length, 1);
				assert.equal(git("rev-parse", "child").trim(), commit);
			},
			ctx,
			{ principal },
		);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(ctx);
	}
});
