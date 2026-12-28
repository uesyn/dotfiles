import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { owner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_CONFIG, GondolinMachine } from "../contract.ts";

it("discovers a symlinked plugin in the shared root", async () => {
	const dir = await mkdtemp(join(tmpdir(), "gondolin-shared-root-"));
	let server: Awaited<ReturnType<typeof testServer>> | undefined;
	try {
		const root = join(dir, "plugins");
		await mkdir(root);
		await symlink(fileURLToPath(new URL("../", import.meta.url)), join(root, "uesyn.gondolin-machine"), "dir");
		server = await testServer({ sharedRoot: root }, context);
		const things = await thingsStore(server.host, context);
		const machine = await things.make(
			{
				kind: GondolinMachine.name,
				name: "Gondolin shared root test",
				workspace: things.pi,
				input: DEFAULT_CONFIG,
				by: { kind: "person", person: (await owner(server, context)).person },
			},
			context,
		);
		assert.ok(machine);
	} finally {
		try {
			await server?.close(context);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}
});
