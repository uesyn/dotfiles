import {
	admin,
	arr,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { containerPlugin } from "./plugin.ts";
export const Runtime = oneOf("docker", "podman", "container");
export type Runtime = Static<typeof Runtime>;
const Id = str({ min: 1, max: 255, pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$" });
export const LocalConfig = obj({
	runtime: Runtime,
	id: Id,
	created: str({ min: 1, max: 128 }),
	user: str({ max: 128, pattern: "^([a-zA-Z0-9_][a-zA-Z0-9_.-]*(:[a-zA-Z0-9_][a-zA-Z0-9_.-]*)?)?$" }),
	cwd: str({ max: 4096, pattern: "^/" }),
});
export type LocalConfig = Static<typeof LocalConfig>;
export const Details = obj({
	id: Id,
	created: str(),
	name: str(),
	image: str(),
	cwd: str(),
	user: str(),
	mounts: arr(str()),
	networks: arr(str()),
	ports: arr(str()),
});
export type Details = Static<typeof Details>;
export const Discovery = containerPlugin.remote("discovery", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { list: method(Runtime, arr(Details)), test: method(LocalConfig, nul()) },
});
export const ContainerMachine = containerPlugin.thing("existing", {
	implements: Machine,
	version: 1,
	make: { atLeast: admin, for: "people" },
	placeAtLeast: admin,
	input: LocalConfig,
	state: { config: union([LocalConfig, nul()]) },
	methods: { configure: method(LocalConfig, nul()) },
	ticks: {
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["config", "configure"], atLeast: admin },
	},
});
export type ContainerMachineId = IdOf<typeof ContainerMachine>;
