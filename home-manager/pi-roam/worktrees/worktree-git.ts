import type { Plan, Repository } from "./worktrees.ts";

export type Run = (...args: string[]) => Promise<string>;

// Paths come from the selected machine, not necessarily the server's filesystem.
export function destination(root: string, id: string) {
	// Keep checkouts made from another Pi checkout next to it, not chained by id.
	return `${root.replace(/(?:\.pi-[a-f0-9]{12})+$/, "")}.pi-${id}`;
}

export async function inspect(git: Run): Promise<Repository> {
	const paths = await git("rev-parse", "--show-toplevel", "--show-prefix");
	const [root, prefix, ...rest] = paths.split("\n");
	if (!root || prefix === undefined || rest.length || /[\r\n]/.test(root + prefix))
		throw Error("Unsupported repository path");
	const current = await git("rev-parse", "--abbrev-ref", "HEAD");
	const head = await git("rev-parse", "--verify", "HEAD^{commit}");
	const rows = await git(
		"for-each-ref",
		"--format=%(refname:strip=2)%00%(objectname)%00%(worktreepath)%00",
		"refs/heads/",
	);
	const branches = [];
	const entries = rows.split("\0");
	for (let i = 0; i + 2 < entries.length; i += 3) {
		branches.push({ name: entries[i].replace(/^\n/, ""), commit: entries[i + 1], path: entries[i + 2] });
	}
	return { root: root as Repository["root"], prefix, current, head, branches };
}

// Validate against a fresh snapshot, never use a client-supplied checkout path or revision expression.
export async function prepare(git: Run, plan: Plan) {
	const repo = await inspect(git);
	const stale = "Repository changed. Reopen the branch picker and select again.";
	if (repo.root !== plan.root || !/^[a-f0-9]{12}$/.test(plan.id)) throw Error(stale);
	const { branch, mode } = plan;
	if (branch.startsWith("-") || branch === "HEAD") throw Error("Invalid branch name");
	await git("check-ref-format", `refs/heads/${branch}`);
	const selected = repo.branches.find((b) => b.name === branch);
	const target = destination(repo.root, plan.id);
	if (mode === "share") {
		if (!selected?.path || selected.path !== plan.path || selected.commit !== plan.commit) throw Error(stale);
		return { root: selected.path, prefix: repo.prefix };
	}
	// Don't leave a new checkout behind when a monorepo subproject is absent on the chosen branch.
	if (repo.prefix) {
		if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(plan.commit)) throw Error(stale);
		const kind = await git("cat-file", "-t", `${plan.commit}:${repo.prefix.slice(0, -1)}`).catch(() => "");
		if (kind !== "tree") throw Error("Project folder missing from this revision");
	}
	if (mode === "new") {
		if (selected) throw Error("Branch already exists. Choose Existing branch instead.");
		const commit = plan.base ? repo.branches.find((b) => b.name === plan.base)?.commit : repo.head;
		if (commit !== plan.commit) throw Error(stale);
		await git("worktree", "add", "--no-track", "-b", branch, "--", target, commit);
	} else {
		if (!selected || selected.path || selected.commit !== plan.commit) throw Error(stale);
		await git("worktree", "add", "--", target, branch);
	}
	return { root: target, prefix: repo.prefix };
}
