import { listCheckouts } from "./checkouts.ts";
import type { Plan, Target } from "./contract.ts";

export type Run = (...args: string[]) => Promise<string>;

// The main checkout is stable even when the selected folder is a linked checkout.
export function directory(main: string, project: string) {
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(project) || !main.startsWith("/") || /[\r\n]/.test(main) || main === "/")
		throw Error("Unsupported project ID or repository path");
	return `${main}.worktrees/${project}/`;
}

export async function inspect(git: Run, project: string) {
	const [root, prefix, ...extra] = (await git("rev-parse", "--show-toplevel", "--show-prefix")).split("\n");
	if (!root || prefix === undefined || extra.length || /[\r\n]/.test(root + prefix))
		throw Error("Invalid repository path");
	const all = await listCheckouts(git);
	const main = all[0];
	if (!main || main.bare) throw Error("Select a non-bare repository");
	const parent = directory(main.root, project);
	const rows = all
		.filter((row) => row.main || (row.root.startsWith(parent) && /^[a-f0-9]{12}$/.test(row.root.slice(parent.length))))
		.filter((row) => !row.prunable && row.head)
		.map((row) => ({ root: row.root, head: row.head!, branch: row.branch ?? "", main: row.main, locked: row.locked }));
	if (!rows.some((row) => row.root === root)) throw Error("Select the main checkout or a worktree of this project");
	const current = await git("rev-parse", "--abbrev-ref", "HEAD");
	const head = await git("rev-parse", "--verify", "HEAD^{commit}");
	const refs = await git(
		"for-each-ref",
		"--format=%(refname:strip=2)%00%(objectname)%00%(if)%(worktreepath)%(then)yes%(end)",
		"refs/heads/",
	);
	const branches = refs
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [name, commit, taken] = line.split("\0");
			if (!name || !commit || taken === undefined) throw Error("Invalid Git branch");
			return { name, commit, taken: !!taken };
		});
	return { root, prefix, current, head, branches, rows, parent };
}

type Repo = Awaited<ReturnType<typeof inspect>>;
const stale = "Repository changed. Refresh and select again.";
export function select(repo: Repo, target: Omit<Target, "root"> & { root: string }) {
	const row = repo.rows.find((r) => r.root === target.root && r.branch === target.branch && r.head === target.head);
	if (!row) throw Error(stale);
	return row;
}

export async function create(git: Run, repo: Repo, plan: Plan) {
	const { branch, mode, commit } = plan;
	if (repo.root !== plan.root || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) throw Error(stale);
	if (branch.startsWith("-") || branch === "HEAD") throw Error("Invalid branch name");
	await git("check-ref-format", `refs/heads/${branch}`);
	const selected = repo.branches.find((b) => b.name === branch);
	const root = repo.parent + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
	if (repo.prefix && (await git("cat-file", "-t", `${commit}:${repo.prefix.slice(0, -1)}`)) !== "tree")
		throw Error("Project folder missing from this revision");
	if (mode === "new") {
		if (selected) throw Error("Branch already exists");
		if ((plan.base ? repo.branches.find((b) => b.name === plan.base)?.commit : repo.head) !== commit)
			throw Error(stale);
		await git("worktree", "add", "--no-track", "-b", branch, "--", root, commit);
	} else {
		if (!selected || selected.taken || selected.commit !== commit) throw Error(stale);
		await git("worktree", "add", "--", root, branch);
	}
	return { root, branch, head: commit };
}

export async function dirty(git: Run, root: string) {
	return !!(await git(
		"-C",
		root,
		"status",
		"--porcelain=v1",
		"-z",
		"--untracked-files=all",
		"--ignored",
		"--ignore-submodules=none",
	));
}

// Do not run removal from inside the directory being removed. No --force,
// branch deletion, recursive filesystem deletion or fallback to a guessed path.
export async function remove(git: Run, project: string, target: Target, unused: () => Promise<boolean>) {
	const repo = await inspect(git, project);
	const row = select(repo, target);
	const { root } = row;
	if (row.main || row.locked || !row.branch || repo.root === root) throw Error("Protected checkout");
	// Session enumeration can take time. Check the checkout itself afterwards.
	if (!(await unused())) throw Error("Worktree in use");
	if (
		(await git("-C", root, "rev-parse", "--show-toplevel")) !== root ||
		(await git("-C", root, "symbolic-ref", "HEAD")) !== `refs/heads/${row.branch}` ||
		(await git("-C", root, "rev-parse", "HEAD")) !== row.head
	)
		throw Error(stale);
	if (
		(await git("-C", root, "ls-files", "-v", "-z")).split("\0").some((line) => line && !line.startsWith("H ")) ||
		/(^|\0)160000 /.test(await git("-C", root, "ls-files", "--stage", "-z"))
	)
		throw Error("Hidden changes or submodules");
	if (await dirty(git, root)) throw Error("Worktree has changes or ignored files");
	await git("worktree", "remove", "--", root);
}
