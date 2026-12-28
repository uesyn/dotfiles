import {
	Session,
	SessionId,
	obj,
	str,
	method,
	int,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { btw } from "./plugin.ts";
export const Side = btw.remote("side", {
	version: 1,
	params: {
		session: SessionId,
		conversation: ConversationKey,
		thread: str({ min: 1, max: 64 }),
	},
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { partial: str() },
	methods: {
		ask: method(
			obj({
				question: str({ min: 1, max: 16000 }),
				turn: int({ min: 0, max: 100 }),
			}),
			obj({ answer: str(), cached: int(), input: int(), reads: int() }),
		),
		stop: method(),
	},
	ticks: { send: { gives: ["partial", "ask", "stop"] } },
});
