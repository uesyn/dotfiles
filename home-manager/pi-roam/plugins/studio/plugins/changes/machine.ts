import { type Context, invalid } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { messages } from "./messages.ts";
import type { Version } from "./version.ts";
import { REVIEW_BYTES_MAX, type Comparison, type LatestView, type ReviewCursor } from "../../review-sdk/latest.ts";
import { reviewProgram } from "./machine-program.ts";

const program = reviewProgram(REVIEW_BYTES_MAX);
type Request =
	| { kind: "history" }
	| { kind: "identity" }
	| {
		kind: "latest";
		comparison?: Comparison;
		folder: string;
		base?: string;
		path?: string;
		observe?: boolean;
		digestOnly?: boolean;
		ifNoneMatch?: string;
		quoteSide?: "old" | "new";
		context?: ReviewCursor["context"];
		line?: number;
		column?: number;
	}
	| { kind: "destroy"; homeId: string; volume: string };
type Snapshot = {
	version?: Version;
	overLimit?: boolean;
	status: "untracked" | "added" | "modified" | "deleted" | "typechange" | "noDiff";
};
type Reply = {
	history: { id: string; title: string }[];
	identity: string;
	latest: {
		head: string;
		base: string;
		partial?: boolean;
		conflicts?: number;
		conflict?: boolean;
		files: (Snapshot & { path: string; stage?: "staged" | "partial" | "indexOnly" | "conflict"; index?: Snapshot })[];
		version?: Version;
		preview?: Omit<LatestView, "display" | "stamp">;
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
	// Shared context travels on both sides; JSON can escape one byte as six characters.
	const outputLimit = request.kind === "latest" && request.path ? 8 * 1024 * 1024 : 4 * 1024 * 1024;
	let output = "";
	const reply = await on.env.exec(
		["node", "--input-type=commonjs", "-e", program, input],
		{
			cwd: root,
			timeout: request.kind === "latest" ? 120 : 30,
			env,
			onOutput(data, _, info) {
				if (info.stream === "stdout" && output.length <= outputLimit) output += data;
			},
		},
		ctx,
	);
	if (!reply.ok || reply.value.exitCode !== 0 || output.length > outputLimit)
		throw Error("Review machine unavailable");
	return JSON.parse(output);
}
