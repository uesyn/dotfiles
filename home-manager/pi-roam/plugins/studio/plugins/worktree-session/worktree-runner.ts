import { type Context, type FolderPath, withCancel } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { messages, WorktreeError } from "./messages.ts";
import type { Run } from "./worktree-git.ts";

export class NotRepository extends Error {}

export function runner(at: MachineHost, cwd: FolderPath, context: Context): Run {
	async function execute(args: string[], consume?: (text: string) => void) {
		const run = withCancel(context);
		let output = "",
			error = "";
		const result = await at.env.exec(
			["git", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "color.ui=false", ...args],
			{
				cwd,
				timeout: args[0] === "worktree" ? 120_000 : 15_000,
				env: { GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_PAGER: "cat", LC_ALL: "C" },
				onOutput(text, _, info) {
					if (info.stream === "stderr") error = (error + text).slice(0, 2048);
					else if (consume) consume(text);
					else {
						output += text;
						if (output.length > 2_000_000) run.cancel(new WorktreeError(messages.message("largeOutput")));
					}
				},
			},
			run.context,
		);
		if (!result.ok) throw Error(result.error.message);
		// Only the initial repository probe can answer "not Git". Other failures must block Start.
		if (
			args[0] === "rev-parse" &&
			args[1] === "--show-toplevel" &&
			result.value.exitCode === 128 &&
			/^fatal: not a git repository \(or any (?:of the parent directories|parent up to mount point )/.test(error)
		)
			throw new NotRepository(error.trim());
		if (result.value.exitCode !== 0 || (consume && error))
			throw error.trim() ? Error(error.trim()) : new WorktreeError(messages.message("gitFailed"));
		return output.replace(/\n$/, "");
	}
	const git: Run = (...args) => execute(args);
	git.stream = async (args, consume) => {
		await execute(args, consume);
	};
	return git;
}
