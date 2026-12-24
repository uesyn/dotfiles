import { type Context, type FolderPath, withCancel } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import type { Run } from "./worktree-git.ts";

export function runner(at: MachineHost, cwd: FolderPath, context: Context): Run {
	return async (...args) => {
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
					else if ((output += text).length > 2_000_000) run.cancel(Error("Git output too large"));
				},
			},
			run.context,
		);
		if (!result.ok) throw Error(result.error.message);
		if (result.value.exitCode !== 0) throw Error(error.trim() || "Git failed");
		return output.replace(/\n$/, "");
	};
}
