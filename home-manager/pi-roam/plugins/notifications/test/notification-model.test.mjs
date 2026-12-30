// Explicit-state model check. No browser, clock, push service or running Pi.
import { test } from "node:test";
import assert from "node:assert/strict";
import { completionState } from "../policy.ts";

const answer = { main: "1", answeredAt: 10 };
const idle = { ...answer, run: "idle", busy: 0 };

// Representatives of every equality/order class tested by completionState.
test("a send decision requires the current main answer, idle main and zero busy", (t) => {
	let checked = 0;
	for (const main of ["1", "2"]) {
		for (const answeredAt of [9, 10, 11]) {
			for (const run of ["busy", "idle", "failed", "stopped"]) {
				for (const busy of [0, 1, 2]) {
					const row = { main, answeredAt, run, busy };
					const result = completionState(answer, row);
					assert.equal(result === "send", main === "1" && answeredAt === 10 && run === "idle" && busy === 0);
					const waiting = answeredAt < 10 || (answeredAt === 10 && run === "idle" && busy > 0);
					assert.equal(result === "wait", main === "1" && waiting);
					assert.equal(completionState({ main: "1" }, row), "drop");
					checked += 2;
				}
			}
		}
	}
	assert.equal(completionState(answer, null), "wait");
	assert.equal(completionState({ main: "1" }, null), "drop");
	t.diagnostic(`${checked + 2} snapshot cases`);
});

// One eligible device, one sign-in, one completion. Other authorization checks
// succeed; expiry/abort can only remove paths. Track the published row, not
// unreported worker state.
const rows = {
	child: { ...idle, busy: 1 },
	idle,
	resumed: { ...idle, run: "busy", busy: 1 },
	newer: { ...idle, answeredAt: 11 },
};
const initial = {
	row: "child", phase: "watch", attempt: 1,
};

function* edges(s) {
	// An asynchronous child report can resume main in the same publication
	// or after an intermediate idle publication. A newer answer supersedes it.
	if (s.row === "child") yield ["child finishes", { row: "idle" }];
	if (s.row === "child" || s.row === "idle") yield ["main resumes", { row: "resumed" }];
	if (s.row === "resumed") yield ["new answer", { row: "newer" }];
	// server.ts: until -> projectOf -> deliver's projectOf
	// -> asynchronous activeSubject -> push.ts request. A rejected attempt
	// terminates this job; a transient response re-enters deliver.
	const decision = completionState(answer, rows[s.row]);
	switch (s.phase) {
		case "watch":
			if (decision === "send") yield ["release watch", { phase: "select" }];
			break;
		case "select":
			if (decision === "send") yield ["select project", { phase: "check" }];
			break;
		case "check":
			if (decision === "send") yield ["check row", { phase: "authorized" }];
			break;
		case "authorized":
			yield ["request", { phase: "sent" }];
			break;
		case "sent":
			if (s.attempt < 3) yield ["retry", { phase: "check", attempt: s.attempt + 1 }];
			break;
	}
}

test("explore interleavings to a fixed point and report counterexamples to stronger guarantees", (t) => {
	const queue = [[initial, []]];
	const seen = new Set([JSON.stringify(initial)]);
	const witnesses = new Map();
	let transitions = 0;
	for (const [s, path] of queue) {
		for (const [action, patch] of edges(s)) {
			transitions++;
			const trace = [...path, action];
			if (action === "main resumes" && s.phase === "sent" && !witnesses.has("resume after request"))
				witnesses.set("resume after request", trace);
			if (action === "check row" || action === "release watch") assert.equal(s.row, "idle");
			if (action === "request") {
				assert.ok(trace.includes("child finishes"));
				assert.ok(trace.lastIndexOf("check row") > trace.lastIndexOf("retry"));
				const witness = (key) => {
					if (!witnesses.has(key)) witnesses.set(key, trace);
				};
				if (s.row === "resumed") witness("working at request");
				if (s.row === "newer") witness("superseded at request");
			}
			const next = { ...s, ...patch };
			const key = JSON.stringify(next);
			if (!seen.has(key)) {
				seen.add(key);
				queue.push([next, trace]);
			}
		}
	}
	assert.ok(queue.some(([s]) => s.phase === "sent" && s.attempt === 3), "retry paths reachable");
	t.diagnostic(`${seen.size} reachable states, ${transitions} edges`);
	for (const [property, trace] of witnesses) t.diagnostic(`${property}: ${trace.join(" -> ")}`);
});
