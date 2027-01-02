import { appendedPath, pathBelow, pathParts } from "@earendil-works/pi-roam/v1";
import { messages, WorktreeError } from "./messages.ts";
import { listCheckouts } from "./checkouts.ts";
import type { Plan, Target } from "./contract.ts";

export type Run = {
	(...args: string[]): Promise<string>;
	stream?: (args: string[], consume: (text: string) => void) => Promise<void>;
};

// The main checkout is stable even when the selected folder is a linked checkout.
export function directory(main: string, project: string) {
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(project) || pathParts(main)?.root !== "/" || /[\r\n]/.test(main) || main === "/")
		throw new WorktreeError(messages.message("unsupported"));
	return appendedPath(`${main}.worktrees`, project)!;
}

export async function inspect(git: Run, project: string) {
	const [root, prefix, ...extra] = (await git("rev-parse", "--show-toplevel", "--show-prefix")).split("\n");
	if (!root || prefix === undefined || extra.length || /[\r\n]/.test(root + prefix))
		throw new WorktreeError(messages.message("invalidPath"));
	const all = await listCheckouts(git);
	const main = all[0];
	if (!main || main.bare) throw new WorktreeError(messages.message("bare"));
	const parent = directory(main.root, project);
	const rows = all
		.filter((row) => {
			if (row.main) return true;
			const names = pathBelow(parent, row.root);
			return names?.length === 1 && /^[a-f0-9]{12}$/.test(names[0]) && appendedPath(parent, names[0]) === row.root;
		})
		.filter((row) => !row.prunable && row.head)
		.map((row) => ({
			root: row.root,
			head: row.head!,
			branch: row.branch ?? "",
			main: row.main,
			locked: row.locked,
		}));
	if (!rows.some((row) => row.root === root)) throw new WorktreeError(messages.message("checkout"));
	const current = await git("rev-parse", "--abbrev-ref", "HEAD");
	const head = await git("rev-parse", "--verify", "HEAD^{commit}");
	const refs = await git(
		"for-each-ref",
		"--format=%(refname:strip=2)%00%(objectname)",
		"refs/heads/",
	);
	const branches = refs
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [name, commit] = line.split("\0");
			if (!name || !commit) throw new WorktreeError(messages.message("invalidBranch"));
			return { name, commit };
		});
	return { root, prefix, current, head, branches, rows, parent };
}

type Repo = Awaited<ReturnType<typeof inspect>>;
export function select(repo: Repo, target: Omit<Target, "root"> & { root: string }) {
	const row = repo.rows.find((r) => r.root === target.root && r.branch === target.branch && r.head === target.head);
	if (!row) throw new WorktreeError(messages.message("stale"));
	return row;
}

export async function create(git: Run, repo: Repo, plan: Plan) {
	const { branch, commit } = plan;
	if (repo.root !== plan.root || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
		throw new WorktreeError(messages.message("stale"));
	if (branch.startsWith("-") || branch === "HEAD") throw new WorktreeError(messages.message("invalidName"));
	await git("check-ref-format", `refs/heads/${branch}`);
	const selected = repo.branches.find((b) => b.name === branch);
	const root = appendedPath(repo.parent, crypto.randomUUID().replaceAll("-", "").slice(0, 12))!;
	if (repo.prefix && (await git("cat-file", "-t", `${commit}:${repo.prefix.slice(0, -1)}`)) !== "tree")
		throw new WorktreeError(messages.message("missingFolder"));
	if (selected) throw new WorktreeError(messages.message("exists"));
	if ((plan.base ? repo.branches.find((b) => b.name === plan.base)?.commit : repo.head) !== commit)
		throw new WorktreeError(messages.message("stale"));
	await git("worktree", "add", "--no-track", "-b", branch, "--", root, commit);
	// Metadata belongs to this checkout, never to the shared repository config. If
	// recording fails, keep the checkout but never offer its branch for deletion.
	const base = plan.base || repo.rows.find((row) => row.root === repo.root)?.branch;
	if (base) await recordBase(git, root, branch, base).catch(() => {});
	return { root, branch, head: commit };
}

// Git removes this private file with the linked checkout's administrative directory.
async function metadata(git: Run, root: string) {
	const dir = await git("-C", root, "rev-parse", "--absolute-git-dir");
	if (pathParts(dir)?.root !== "/" || /[\r\n]/.test(dir)) throw new WorktreeError(messages.message("invalidDir"));
	return ["config", "--file", appendedPath(dir, "pi-worktree")!, "--no-includes"];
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
	if (pending || unsafe) throw new WorktreeError(messages.message("unsafeIndex"));
}

export async function checkClean(git: Run, root: string) {
	if (await git("-C", root, "status", "--porcelain=v1", "--untracked-files=normal", "--ignored"))
		throw new WorktreeError(messages.message("dirtyArchive"));
}

// Never run from inside the directory being removed. Only a verified session deletion may discard changes.
export async function discardSessionWorktree(
	git: Run,
	project: string,
	target: Omit<Target, "root"> & { root: string },
	unused: () => Promise<boolean>,
	deleteMergedInto?: string,
	requireClean = false,
) {
	const repo = await inspect(git, project);
	const row = select(repo, target);
	const { root } = row;
	if (row.main || row.locked || !row.branch || repo.root === root)
		throw new WorktreeError(messages.message("protectedCheckout"));
	// Session enumeration can take time. Check the checkout itself afterwards.
	if (!(await unused())) throw new WorktreeError(messages.message("inUse"));
	if (
		(await git("-C", root, "rev-parse", "--show-toplevel")) !== root ||
		(await git("-C", root, "symbolic-ref", "HEAD")) !== `refs/heads/${row.branch}` ||
		(await git("-C", root, "rev-parse", "HEAD")) !== row.head
	)
		throw new WorktreeError(messages.message("stale"));
	await checkIndex(git, root);
	if (deleteMergedInto !== undefined && (!deleteMergedInto || (await mergedInto(git, repo, row)) !== deleteMergedInto))
		throw new WorktreeError(messages.message("mergeFailed"));
	if (!(await unused())) throw new WorktreeError(messages.message("inUse"));
	const fresh = select(await inspect(git, project), target);
	if (fresh.main || fresh.locked) throw new WorktreeError(messages.message("stale"));
	if (requireClean) await checkClean(git, root);
	await git("worktree", "remove", ...(requireClean ? [] : ["--force"]), "--", root);
	if (deleteMergedInto !== undefined) {
		// Two separate operations. Recheck both refs and let Git veto deletion too.
		try {
			if ((await git("rev-parse", "--verify", `refs/heads/${row.branch}`)) !== row.head)
				throw new WorktreeError(messages.message("stale"));
			await git("merge-base", "--is-ancestor", row.head, `refs/heads/${deleteMergedInto}`);
			await git("branch", "-d", "--", row.branch);
		} catch {
			throw new WorktreeError(messages.message("branchCleanup", row.branch));
		}
	}
}
