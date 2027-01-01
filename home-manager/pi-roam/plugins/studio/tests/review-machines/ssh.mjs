import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";

// Only the ephemeral public key is copied into the disposable guest. Trust the
// host key read directly from this container, not a network scan.
export async function ssh(root, docker, t) {
	// This isolated test process only: system sign-in must not inherit user
	// config, jump hosts, multiplexed sessions or the normal agent.
	const path = process.env.PATH;
	await writeFile(
		join(root, "ssh"),
		`#!/bin/sh
PATH="\${PATH#*:}"
export PATH
exec ssh -F /dev/null -o IdentityAgent=none -o ControlMaster=no -o ControlPath=none "$@"
`,
		{ mode: 0o700 },
	);
	process.env.PATH = `${root}:${path}`;
	t.after(() => {
		process.env.PATH = path;
	});
	const host = "127.0.0.1";
	const listener = createServer();
	await new Promise((resolve, reject) => listener.once("error", reject).listen(0, host, resolve));
	const { port } = listener.address();
	await new Promise((resolve) => listener.close(resolve));
	const identityFile = join(root, "identity");
	execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", identityFile]);
	// Fixed loopback port across stop/start. Never forward the caller's SSH agent.
	const id = docker(
		"run",
		"--pull=never",
		"-d",
		"-p",
		`${host}:${port}:2222`,
		"--entrypoint",
		"sh",
		process.env.TEST_REVIEW_SSH_IMAGE,
		"-ec",
		`
			if ! test -e /etc/ssh/test_host; then
				ssh-keygen -q -t ed25519 -N '' -C '' -f /etc/ssh/test_host
				usermod -p '*' "$(id -un 1000)"
			fi
			exec /usr/sbin/sshd -D -e -f /dev/null -p 2222 -h /etc/ssh/test_host \\
				-o PermitRootLogin=no -o DisableForwarding=yes -o AuthenticationMethods=publickey \\
				-o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \\
				-o AuthorizedKeysFile=/etc/ssh/test_authorized_keys`,
	);
	try {
		docker("cp", `${identityFile}.pub`, `${id}:/etc/ssh/test_authorized_keys`);
		const user = docker("exec", id, "id", "-un", "1000");
		const cwd = docker("exec", "--user", user, id, "mktemp", "-d", "/tmp/review-test-XXXXXXXX");
		const key = docker("exec", id, "cat", "/etc/ssh/test_host.pub").split(" ").slice(0, 2).join(" ");
		return {
			id,
			plugins: [],
			kind: "pi.ssh.host",
			cwd,
			input: { address: { host, port, user }, hostKeys: [key], signIn: { kind: "system", identityFile } },
		};
	} catch (e) {
		docker("rm", "-fv", id);
		throw e;
	}
}
