import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { Location } from "@earendil-works/pi-roam/v1/harness";
import { AddIcon, CheckIcon, type CommandResult, FolderIcon, FolderOpenIcon } from "@earendil-works/pi-roam/v1/web";
import { CommandGroup, CommandItem, useCommandMenuQuery } from "@earendil-works/pi-roam/v1/web/commands";
import { useEffect, useState } from "react";
import { messages } from "./messages.ts";
import { destination } from "./worktree-git.ts";
import { useGit, type WorktreeChoice } from "./worktree-location.ts";
import type { Plan, Repository } from "./worktrees.ts";

type Picker = {
	workspace: WorkspaceId;
	location: Location;
	choice: WorktreeChoice;
	pick: (location: Location) => CommandResult;
};
type Branch = Repository["branches"][number];
type Page = Picker & { repo: Repository };
const matches = (q: string, label: string) => label.toLowerCase().includes(q.toLowerCase());
const suffix = () =>
	Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => n.toString(16).padStart(2, "0")).join("");

// Keep folder search and keyboard navigation in the existing command menu.
export function WorktreeRows(props: Picker & { listed: Location | undefined }) {
	const { location, workspace } = props;
	const {
		api,
		action: { overlap },
	} = useGit(workspace, location);
	const [repo, setRepo] = useState<Repository>();
	const folder = location.folder;
	const query = useCommandMenuQuery().trim();
	useEffect(() => {
		setRepo(undefined);
		if (!api) return;
		let active = true;
		void overlap((ctx) => api.inspect({ folder }, ctx)).then((result) => {
			if (active && result.kind === "done") setRepo(result.value);
		});
		return () => {
			active = false;
		};
	}, [folder, api, overlap]);
	if (!repo) return null;
	const page = { ...props, repo };
	const branch = repo.current === "HEAD" ? repo.head.slice(0, 8) : repo.current;
	const create = matches(query, "New branch");
	const existing = repo.branches.filter((b) => !b.path);
	const choose = existing.length > 0 && matches(query, "Existing branch");
	const found = query ? existing.filter((b) => matches(query, b.name)).slice(0, 20) : [];
	// Don't repeat the project preset. A branch-name search can still find it.
	const listed = props.listed?.machine === location.machine ? props.listed.folder : undefined;
	const linked = repo.branches.filter((b) => {
		if (!b.path || b.path === repo.root || !matches(query, b.name)) return false;
		const target = repo.prefix ? `${b.path}/${repo.prefix.slice(0, -1)}` : b.path;
		return query !== "" || target !== listed;
	});
	if (!create && !choose && !linked.length && !found.length) return null;
	return (
		<>
			{(create || choose || found.length > 0) && (
				<CommandGroup title={messages.message("worktreeGroup", branch)}>
					{create && (
						<CommandItem
							title="New branch…"
							hint="Create a branch and worktree"
							icon={AddIcon}
							onPick={() => ({ page: <Base {...page} /> })}
						/>
					)}
					{choose && (
						<CommandItem
							title="Existing branch…"
							hint="Create a worktree for an existing branch"
							icon={FolderOpenIcon}
							onPick={() => ({ page: <Existing {...page} /> })}
						/>
					)}
					{found.map((b) => (
						<CommandItem
							key={b.name}
							title={b.name}
							hint="Create a worktree for this branch"
							icon={FolderOpenIcon}
							onPick={() => confirmBranch(page, b)}
						/>
					))}
				</CommandGroup>
			)}
			{linked.length > 0 && (
				<CommandGroup title="Existing worktrees">
					{linked.map((b) => (
						<CommandItem
							key={b.name}
							title={b.name}
							hint={b.path}
							icon={FolderIcon}
							onPick={() => confirmBranch(page, b)}
						/>
					))}
				</CommandGroup>
			)}
		</>
	);
}

function Base(page: Page) {
	const q = useCommandMenuQuery().trim();
	const { repo } = page;
	const head = `HEAD · ${repo.current}`;
	return (
		<CommandGroup title={messages.message("worktreeBase")}>
			{matches(q, head) && (
				<CommandItem
					title={head}
					hint={repo.head.slice(0, 8)}
					icon={CheckIcon}
					onPick={() => ({ page: <Name {...page} base="" commit={repo.head} /> })}
				/>
			)}
			{repo.branches
				.filter((b) => b.path !== repo.root && matches(q, b.name))
				.map((b) => (
					<CommandItem
						key={b.name}
						title={b.name}
						hint={b.commit.slice(0, 8)}
						onPick={() => ({ page: <Name {...page} base={b.name} commit={b.commit} /> })}
					/>
				))}
		</CommandGroup>
	);
}

function Existing(page: Page) {
	const q = useCommandMenuQuery().trim();
	return (
		<CommandGroup title={messages.message("worktreeBranches")}>
			{page.repo.branches
				.filter((b) => !b.path && matches(q, b.name))
				.map((b) => (
					<CommandItem key={b.name} title={b.name} hint={b.commit.slice(0, 8)} onPick={() => confirmBranch(page, b)} />
				))}
		</CommandGroup>
	);
}
function confirmBranch(page: Page, b: Branch) {
	const plan: Plan = {
		mode: b.path ? "share" : "existing",
		branch: b.name,
		path: b.path,
		commit: b.commit,
		root: page.repo.root,
		base: "",
		id: suffix(),
	};
	return { page: <Confirm {...page} plan={plan} /> };
}
function Confirm(props: Page & { plan: Plan }) {
	return (
		<CommandGroup title={messages.message("worktreeConfirm")}>
			<Apply {...props} />
		</CommandGroup>
	);
}
function Name(props: Page & { base: string; commit: string }) {
	const [id] = useState(suffix);
	const branch = useCommandMenuQuery().trim() || `pi/${id.slice(0, 8)}`;
	const plan: Plan = {
		mode: "new",
		branch,
		path: "",
		commit: props.commit,
		base: props.base,
		root: props.repo.root,
		id,
	};
	const error = props.repo.branches.some((b) => b.name === branch)
		? "Branch already exists"
		: branch.length > 512 ||
				branch === "HEAD" ||
				/^-|[\s~^:?*\[\\]|\.\.|\/\/|@\{|[./]$|(^|\/)\.|\.lock(\/|$)/.test(branch)
			? "Invalid branch name"
			: "";
	return (
		<CommandGroup title={messages.message("worktreeName")}>
			{error ? <CommandItem disabled title={error} onContinue={() => {}} /> : <Apply {...props} plan={plan} />}
		</CommandGroup>
	);
}

// The menu unmounts previous pages on navigation. Hold a fresh reference here for the final pick.
function Apply({ workspace, location, choice, pick, repo, plan }: Page & { plan: Plan }) {
	const { api, action } = useGit(workspace, location);
	const shared = plan.mode === "share";
	const path = plan.path || destination(repo.root, plan.id);
	const verb = shared
		? "Use existing worktree"
		: choice === "move"
			? plan.mode === "new"
				? "Create branch and worktree and move"
				: "Create worktree and move"
			: plan.mode === "new"
				? "Create branch and worktree on send"
				: "Create worktree on send";
	const apply = async () => {
		if (choice !== "move") return choice(location, plan);
		if (!api) throw Error("Worktree unavailable");
		const result = await action.run((ctx) => api.prepare({ folder: location.folder, plan }, ctx));
		if (result.kind !== "done") return result;
		return pick({ machine: location.machine, folder: result.value });
	};
	return (
		<>
			<CommandItem
				title={`${verb} · ${plan.branch}`}
				hint={shared ? "Edits are shared" : "Committed files only"}
				disabled={!api}
				icon={shared ? FolderOpenIcon : AddIcon}
				onPick={apply}
			/>
			<CommandItem
				title={path + (repo.prefix ? `/${repo.prefix}` : "")}
				icon={FolderIcon}
				disabled
				onContinue={() => {}}
			/>
		</>
	);
}
