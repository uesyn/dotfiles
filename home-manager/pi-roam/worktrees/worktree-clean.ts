import type { Run } from "./worktree-git.ts";

// The admin directory is private to this checkout and goes away with it. A new
// checkout of the same branch at the same path must not inherit its ownership.
async function marker(git: Run) {
	const admin = await git("rev-parse", "--absolute-git-dir");
	const common = await git("rev-parse", "--path-format=absolute", "--git-common-dir");
	if (!admin.startsWith(`${common}/worktrees/`)) throw Error("Not a linked worktree");
	return `${admin}/pi-roam-owner`;
}
export async function markCheckout(git: Run, token: string) {
	await git("config", "--file", await marker(git), "pi.owner", token);
}

export async function cleanCheckout(
	git: Run,
	row: { root: string; branch: string; token: string },
	unused: () => Promise<boolean>,
	approved?: string,
) {
	const { root, branch, token } = row;
	if (!/\.pi-[a-f0-9]{12}$/.test(root) || (await git("rev-parse", "--show-toplevel")) !== root) return false;
	if ((await git("config", "--file", await marker(git), "--get", "pi.owner")) !== token) return false;
	if ((await git("symbolic-ref", "HEAD")) !== `refs/heads/${branch}`) return false;
	// A lock, a submodule, or an index that hides local
	// edits are all reasons to leave the directory for manual inspection.
	const records = (await git("worktree", "list", "--porcelain", "-z")).split("\0\0");
	const linked = records.slice(1).find((r) => r.startsWith(`worktree ${root}\0`));
	if (!linked || /\0(locked|prunable)( |\0|$)/.test(linked)) return false;
	if ((await git("ls-files", "-v", "-z")).split("\0").some((line) => line && !line.startsWith("H "))) return false;
	if (/(^|\0)160000 /.test(await git("ls-files", "--stage", "-z"))) return false;
	const head = await git("rev-parse", "--verify", "HEAD");
	const status = await git(
		"status",
		"--porcelain=v1",
		"-z",
		"--untracked-files=all",
		"--ignored",
		"--ignore-submodules=none",
	);
	const snapshot = head + "\0" + status;
	if (approved !== undefined && snapshot !== approved) return false;
	if (!(await unused())) return false;
	if (status && approved === undefined) {
		const lines = status.split("\0").filter(Boolean);
		return {
			snapshot,
			ignored: lines.some((line) => line.startsWith("!! ")),
			changes: lines.some((line) => !line.startsWith("!! ")),
		};
	}
	await git("worktree", "remove", ...(approved !== undefined ? ["--force"] : []), "--", root);
	return true;
}
