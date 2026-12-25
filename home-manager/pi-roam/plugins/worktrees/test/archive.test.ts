import { Project } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { ArchivedList, BACKGROUND_CONTEXT as ctx, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { foldersNow, PlaceFoldersOf } from "@earendil-works/pi-roam/v1/server/files";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";

test("archive visibility and session folder lookup are independent", { timeout: 60000 }, async () => {
	let server = await testServer({}, ctx);
	try {
		const principal = await owner(server, ctx);
		const by = { kind: "person" as const, person: principal.person };
		let db = await thingsStore(server.host, ctx);
		const machine = await server.host.root(
			async (root) => (await root.get(OneThing, { kind: ThisDevice.name })).thing.value as MachineId,
			ctx,
		);
		const folder = join(server.home, "checkout");
		await mkdir(folder);
		const project = await db.makeWorkspace(
			{
				workspace: db.pi,
				kind: Project.name,
				name: "Project",
				input: { folder: server.home },
				by,
			},
			ctx,
		);
		const session = await db.makeWorkspace(
			{
				workspace: project,
				kind: SessionWorkspace.name,
				name: "Example",
				by,
				input: { location: { kind: "folder", location: { machine, folder } } },
			},
			ctx,
		);

		async function check(expected: WorkspaceId[]) {
			await server.host.root(async (root) => {
				const places = await root.get(PlaceFoldersOf, { workspace: session, machine });
				assert.deepEqual(await foldersNow(places, root), [folder]);
			}, ctx);
			await server.host.root(
				async (root) => {
					const archive = await root.get(ArchivedList, { workspace: db.pi, screen: "test.archive" });
					const watch = await archive.list.watch(root);
					try {
						assert.deepEqual(
							archive.list.value.rows.map((row) => row.workspace),
							expected,
						);
					} finally {
						await watch.stop();
					}
				},
				ctx,
				{ principal },
			);
		}

		await check([]);
		await db.setArchived({ parent: project, workspace: session, archived: true }, ctx);
		await check([session]);
		server = await server.restart(ctx);
		db = await thingsStore(server.host, ctx);
		await check([session]);
		await db.setArchived({ parent: project, workspace: session, archived: false }, ctx);
		await check([]);
		// A known child ID still resolves, but the archive lists only the parent.
		await db.setArchived({ parent: db.pi, workspace: project, archived: true }, ctx);
		await check([project]);
		assert.deepEqual(server.errors, []);
	} finally {
		await server.close(ctx);
	}
});
