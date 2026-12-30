import { plugin, admin, method, SessionId, Server, obj, str, oneOf, int, opt } from "@earendil-works/pi-roam/v1";
export const p = plugin("uesyn.notifications");
export const service = p.thing("service", {
	version: 1,
	placeAtLeast: { people: admin, agents: admin },
	seed: { name: "Web Push", input: {} },
	input: obj({}),
	ticks: {},
});
export const events = p.remote("events", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	state: {},
	methods: {
		notify: method(
			obj({
				main: str({ min: 1, max: 80 }),
				kind: oneOf("complete", "failed"),
				id: str({ min: 1, max: 120 }),
				answeredAt: opt(int({ min: 0 })),
			}),
		),
	},
});
export const scope = p.route("push/");
export const api = p.route("settings");
