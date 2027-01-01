// Run only in a disposable machine. Use a guest-private worktree, not a host mount.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "review-work-"));
const id = randomUUID();
const git = (...args) =>
	execFileSync("git", ["-c", `user.name=${id}`, "-c", `user.email=${id}`, "-c", "core.hooksPath=/dev/null", ...args], {
		cwd: root,
		encoding: "utf8",
		env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
	}).trim();
git("init", "-q");
const folder = join(root, "src");
mkdirSync(folder);
const put = (name, value) => writeFileSync(join(folder, name), value);
put("tracked", "base");
put("removed", "old");
git("add", ".");
git("commit", "-qm", "base");
const base = git("rev-parse", "HEAD");
put("tracked", "committed");
git("commit", "-qam", "latest");
put("tracked", "staged");
put("added", "new");
git("add", ".");
git("rm", "--cached", "-q", "src/removed");
put("removed", "untracked replacement");
put("tracked", "working");
put("untracked", "excluded");
console.log(
	JSON.stringify({ root, folder, base, index: readFileSync(join(root, ".git", "index")).toString("base64") }),
);
