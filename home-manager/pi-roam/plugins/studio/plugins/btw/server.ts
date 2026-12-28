import {
	defineFacet,
	callerKeyOf,
	constant,
	allow,
	deny,
} from "@earendil-works/pi-roam/v1";
import { SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { Gate } from "./contract.ts";
export default defineFacet((host) => {
	host.serve(
		Gate,
		({ session, person }, _worker, _admitted, self) => {
			const access = self.get(SessionAccess, {
				session,
				callerKey: callerKeyOf({ kind: "person", person }),
			});
			return {
				allowed: self.derive(
					[access.answer],
					([a]) => a?.ticks.includes("send") === true,
				),
			};
		},
		{
			admit: ({ session }, p) =>
				constant(
					p.kind === "worker" && p.session === session
						? allow({})
						: deny("own worker only"),
				),
		},
	);
});
