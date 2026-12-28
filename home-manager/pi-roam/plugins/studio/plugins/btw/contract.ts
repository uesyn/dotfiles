import {
	Session,
	Server,
	SessionId,
	PersonId,
	obj,
	str,
	arr,
	method,
	bool,
	int,
	type Static,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { btw } from "./plugin.ts";

// Only presentation data crosses the worker boundary. Never expose model context or tool results.
const Key = str({ min: 1, max: 64 });
const Pair = obj({
	question: str(),
	answer: str(),
	cached: int(),
	input: int(),
	reads: int(),
});
const Thread = obj({
	thread: Key,
	history: arr(Pair),
	task: int(),
	waiting: str(),
	error: str(),
});
export type Thread = Static<typeof Thread>;
export const History = btw.remote("questions", {
	version: 1,
	params: { session: SessionId, conversation: ConversationKey },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {
		threads: arr(Thread),
		partial: arr(obj({ task: int(), text: str() })),
		loaded: bool(),
	},
	methods: {
		start: method(
			obj({
				thread: str({ max: 64 }),
				turn: int({ min: 0, max: 99 }),
				question: str({ min: 1, max: 16000 }),
			}),
			obj({ thread: Key, task: int() }),
		),
		stop: method(obj({ thread: Key, task: int() })),
		remove: method(obj({ thread: Key }), bool()),
	},
	ticks: {
		send: {
			gives: ["threads", "partial", "loaded", "start", "stop", "remove"],
		},
	},
});
// A resumed task has no page principal. Only this session's own worker may ask.
export const Gate = btw.remote("send-check", {
	version: 1,
	params: { session: SessionId, person: PersonId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { allowed: bool() },
});
