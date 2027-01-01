import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { messages } from "./messages.ts";
import type { Version } from "./version.ts";
import type { Comparison, Content } from "../../review-sdk/latest.ts";
import { reviewProgram } from "./machine-program.ts";

const program = reviewProgram(256 * 1024);
type Request =
	| { kind: "history" }
	| { kind: "identity" }
	| { kind: "latest"; comparison?: Comparison; folder: string; base?: string; path?: string; observe?: boolean }
	| { kind: "destroy"; homeId: string; volume: string };
type Reply = {
	history: { id: string; title: string }[];
	identity: string;
	latest: {
		head: string;
		base: string;
		partial?: boolean;
		files: { version?: Version; path: string; status: "untracked" | "added" | "modified" | "deleted" | "typechange" }[];
		preview?: { current: Content; before: Content };
	};
	destroy: boolean;
};
export const unavailable = () => invalid("args", "Review unavailable", { message: messages.message("unavailable") });

// Translate only machine failures. Authorization and epoch checks have their own refusals.
export async function reviewCall<R extends Exclude<Request, { kind: "destroy" }>>(
	on: MachineHost,
	root: string,
	request: R,
	ctx: Context,
): Promise<Reply[R["kind"]]> {
	try {
		return await machineCall(on, root, "", request, ctx);
	} catch {
		ctx.abortSignal?.throwIfAborted();
		throw unavailable();
	}
}

export async function machineCall<R extends Request>(
	on: MachineHost,
	root: string,
	scope: string,
	request: R,
	ctx: Context,
): Promise<Reply[R["kind"]]> {
	const env: Record<string, string> = { NODE_OPTIONS: "", NODE_PATH: "" };
	const input = Buffer.from(JSON.stringify({ home: on.home, scope, request })).toString("base64");
	if (on.platform !== "posix" || input.length > 110000) throw Error("Unsupported review request");
	let output = "";
	const reply = await on.env.exec(
		["node", "--input-type=commonjs", "-e", program, input],
		{
			cwd: root,
			timeout: 30,
			env,
			onOutput(data, _, info) {
				if (info.stream === "stdout" && output.length < 4 * 1024 * 1024) output += data;
			},
		},
		ctx,
	);
	if (!reply.ok || reply.value.exitCode !== 0 || output.length > 4 * 1024 * 1024)
		throw Error("Review machine unavailable");
	return JSON.parse(output);
}
