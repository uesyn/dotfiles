import { listCheckouts } from "./checkouts.ts";
import type { Plan, Target } from "./contract.ts";

export type Run = {
	(...args: string[]): Promise<string>;
	stream?: (args: string[], consume: (text: string) => void) => Promise<void>;
};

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
		.filter(
			(row) => row.main || (row.root.startsWith(parent) && /^[a-f0-9]{12}$/.test(row.root.slice(parent.length))),
		)
		.filter((row) => !row.prunable && row.head)
		.map((row) => ({
			root: row.root,
			head: row.head!,
			branch: row.branch ?? "",
			main: row.main,
			locked: row.locked,
		}));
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
		// Metadata belongs to this checkout, never to the shared repository config. If
		// recording fails, keep the checkout but never offer its branch for deletion.
		const base = plan.base || repo.rows.find((row) => row.root === repo.root)?.branch;
		if (base) await recordBase(git, root, branch, base).catch(() => {});
	} else {
		if (!selected || selected.taken || selected.commit !== commit) throw Error(stale);
		await git("worktree", "add", "--", root, branch);
	}
	return { root, branch, head: commit };
}

// Git removes this private file with the linked checkout's administrative directory.
async function metadata(git: Run, root: string) {
	const dir = await git("-C", root, "rev-parse", "--absolute-git-dir");
	if (!dir.startsWith("/") || /[\r\n]/.test(dir)) throw Error("Invalid Git directory");
	return ["config", "--file", `${dir}/pi-worktree`, "--no-includes"];
}

async function recordBase(git: Run, root: string, branch: string, base: string) {
	await git(...(await metadata(git, root)), "pi.origin", JSON.stringify({ root, branch, base }));
}

type Checkout = Repo["rows"][number];
// A missing record (including older checkouts and pre-existing branches), missing base,
// non-ancestor, or failed probe never authorizes branch deletion. Do not infer a base.
export async function mergedInto(git: Run, repo: Repo, row: Checkout): Promise<string | null> {
	if (row.main || !row.branch || /^(?:main|master|gh-pages|release.*)$/.test(row.branch)) return null;
	try {
		const data = JSON.parse(await git(...(await metadata(git, row.root)), "--get", "pi.origin"));
		if (data.root !== row.root || data.branch !== row.branch || data.base === row.branch) return null;
		if ((await listCheckouts(git)).some((other) => other.branch === row.branch && other.root !== row.root))
			return null;
		const base = repo.branches.find((b) => b.name === data.base);
		if (!base) return null;
		await git("merge-base", "--is-ancestor", row.head, `refs/heads/${base.name}`);
		return base.name;
	} catch {
		return null;
	}
}

async function status(git: Run, root: string) {
	return git(
		"-C",
		root,
		"status",
		"--porcelain=v1",
		"-z",
		"--no-renames",
		"--untracked-files=all",
		"--ignored",
		"--ignore-submodules=none",
	);
}
export async function dirty(git: Run, root: string) {
	return !!(await status(git, root));
}

export async function checkIndex(git: Run, root: string) {
	// -v and --stage together expose hidden flags and gitlinks in one pass.
	// Machine output can split anywhere, including inside the mode or path.
	const args = ["-C", root, "ls-files", "-v", "--stage", "-z"];
	let pending = "";
	let unsafe = false;
	function consume(text: string) {
		if (unsafe) return;
		const entries = (pending + text).split("\0");
		pending = entries.pop()!;
		unsafe = pending.length > 65536 || entries.some((entry) => !/^H (?:100644|100755|120000) /.test(entry));
	}
	if (git.stream) await git.stream(args, consume);
	else consume(await git(...args));
	if (pending || unsafe) throw Error("Hidden changes, submodules or incomplete index");
}

// Never run from inside the directory being removed. Only a verified session deletion may discard changes.
export async function remove(
	git: Run,
	project: string,
	target: Target,
	unused: () => Promise<boolean>,
	deleteMergedInto?: string,
	mode: "clean" | "discard" = "clean",
) {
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
	await checkIndex(git, root);
	const force = mode === "discard";
	if (!force && (await dirty(git, root))) throw Error("Worktree has changes or ignored files");
	if (deleteMergedInto !== undefined && (!deleteMergedInto || (await mergedInto(git, repo, row)) !== deleteMergedInto))
		throw Error("Cannot verify merge into the recorded base. Refresh and select again.");
	if (force) {
		if (!(await unused())) throw Error("Worktree in use");
		const fresh = select(await inspect(git, project), target);
		if (fresh.main || fresh.locked) throw Error(stale);
	}
	await git("worktree", "remove", ...(force ? ["--force"] : []), "--", root);
	if (deleteMergedInto !== undefined) {
		// Two separate operations. Recheck both refs and let Git veto deletion too.
		try {
			if ((await git("rev-parse", "--verify", `refs/heads/${row.branch}`)) !== row.head) throw Error(stale);
			await git("merge-base", "--is-ancestor", row.head, `refs/heads/${deleteMergedInto}`);
			await git("branch", "-d", "--", row.branch);
		} catch {
			throw Error(
				`Worktree removed; could not confirm deletion of local branch ${row.branch}. Check Git and refresh.`,
			);
		}
	}
}
