import { messages, WorktreeError } from "./messages.ts";

// Worktrees, unlike local branches, include detached checkouts and locks. Git
// emits the main worktree first. Never infer ownership from a directory name.
export async function listCheckouts(git: (...args: string[]) => Promise<string>) {
	const output = await git("worktree", "list", "--porcelain", "-z");
	if (!output.endsWith("\0\0")) throw new WorktreeError(messages.message("incomplete"));
	return output
		.slice(0, -2)
		.split("\0\0")
		.map((record, index) => {
			const [first, ...fields] = record.split("\0");
			if (!first?.startsWith("worktree ") || first === "worktree ") throw new WorktreeError(messages.message("invalidTree"));
			const value = (key: string) => fields.find((field) => field.startsWith(key + " "))?.slice(key.length + 1);
			const flag = (key: string) => fields.includes(key) || value(key) !== undefined;
			return {
				root: first.slice("worktree ".length),
				main: index === 0,
				branch: value("branch")?.replace(/^refs\/heads\//, "") ?? null,
				head: value("HEAD") ?? null,
				bare: flag("bare"),
				locked: flag("locked"),
				prunable: flag("prunable"),
			};
		});
}
