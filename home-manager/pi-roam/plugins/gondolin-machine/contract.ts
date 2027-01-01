import {
	admin,
	arr,
	bool,
	type IdOf,
	int,
	map,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { gondolinPlugin } from "./plugin.ts";

// Unroll groups to bound nesting in the wire schema (the root counts as level one).
const NetworkCondition = union([
	obj({ type: oneOf("condition"), field: oneOf("host"), operator: oneOf("exact", "domain", "subdomain", "wildcard"), value: str({ min: 1, max: 253 }) }),
	obj({ type: oneOf("condition"), field: oneOf("path"), operator: oneOf("exact", "directory", "prefix"), value: str({ min: 1, max: 4096 }) }),
	obj({ type: oneOf("condition"), field: oneOf("method"), operator: oneOf("exact"), value: str({ min: 1, max: 4096 }) }),
	obj({ type: oneOf("condition"), field: oneOf("protocol"), operator: oneOf("exact"), value: oneOf("http", "https") }),
	obj({ type: oneOf("condition"), field: oneOf("port"), operator: oneOf("exact"), value: int({ min: 1, max: 65535 }) }),
]);
const NetworkGroup4 = obj({
	type: oneOf("group"), operator: oneOf("and", "or"),
	children: arr(NetworkCondition, { min: 1, max: 32 }),
});
const NetworkGroup3 = obj({
	type: oneOf("group"), operator: oneOf("and", "or"),
	children: arr(union([NetworkCondition, NetworkGroup4]), { min: 1, max: 32 }),
});
const NetworkGroup2 = obj({
	type: oneOf("group"), operator: oneOf("and", "or"),
	children: arr(union([NetworkCondition, NetworkGroup3]), { min: 1, max: 32 }),
});
const NetworkGroup = obj({
	type: oneOf("group"), operator: oneOf("and", "or"),
	children: arr(union([NetworkCondition, NetworkGroup2]), { min: 1, max: 32 }),
});
export const NetworkPolicy = obj({
	defaultAction: oneOf("allow", "deny"),
	rules: arr(obj({ name: opt(str({ min: 1, max: 100 })), action: oneOf("allow", "deny"), condition: NetworkGroup }), { max: 256 }),
});
export type NetworkPolicy = Static<typeof NetworkPolicy>;

/** Initial settings; remote engines and arbitrary host commands are deliberately not represented. */
export const LocalConfig = obj({
	memory: str({ min: 2, max: 16, pattern: "^[1-9][0-9]*[MG]$" }),
	cpus: int({ min: 1, max: 128 }),
	networkPolicy: NetworkPolicy,
	image: opt(str({ min: 1, max: 4096 })),
	vmm: opt(oneOf("qemu", "krun", "firecracker")),
	mounts: opt(
		arr(
			obj({
				host: str({ min: 1, max: 4096 }),
				guest: str({ min: 1, max: 4096, pattern: "^/" }),
				readOnly: opt(bool()),
			}),
			{ max: 128 },
		),
	),
	env: opt(map(str({ max: 32768 }))),
	rootfs: opt(
		obj({
			mode: opt(oneOf("memory", "cow", "readonly")),
			size: opt(
				union([
					str({ min: 1, max: 24, pattern: "^[1-9][0-9]*[KMGTPkmgtp]?$" }),
					int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
				]),
			),
		}),
	),
	startTimeoutMs: opt(int({ min: 1, max: Number.MAX_SAFE_INTEGER })),
});
export type LocalConfig = Static<typeof LocalConfig>;
export const DEFAULT_CONFIG: LocalConfig = { memory: "1G", cpus: 2, networkPolicy: { defaultAction: "deny", rules: [] } };

export const VmState = oneOf("stopped", "starting", "running", "stopping", "stop_failed", "unknown", "error");
export type VmState = Static<typeof VmState>;

const GondolinMachineV1 = gondolinPlugin.thing("local", {
	implements: Machine,
	version: 1,
	make: { atLeast: admin, for: "people" },
	placeAtLeast: admin,
	input: LocalConfig,
	state: { config: union([LocalConfig, nul()]), vmState: VmState },
	methods: { configure: method(LocalConfig, nul()), start: method(undefined, nul()), stop: method(undefined, nul()) },
	ticks: {
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["config", "vmState", "configure", "start", "stop"],
			atLeast: admin,
		},
	},
});

// Keep configure for existing holders. Settings pages save against their observed snapshot.
export const GondolinMachine = GondolinMachineV1.evolve((e) =>
	e.addMethod("configureIfCurrent", obj({ expected: LocalConfig, config: LocalConfig }), nul())
		.changeTick("edit", { gives: ["config", "vmState", "configure", "configureIfCurrent", "start", "stop"] }),
);
export type GondolinMachineId = IdOf<typeof GondolinMachine>;
