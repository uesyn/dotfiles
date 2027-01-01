// Disposable web facet for the integration test. Not part of the Nix plugin.
import { collect, defineFacet } from "@earendil-works/pi-roam/v1";
import { useLayoutEffect, useState } from "react";
import { ViewerExtensions, type Resource } from "pi-roam-studio/contract.web";
import { projector, type Binding, type Decoration } from "pi-roam-studio/annotations";

// Exercise a runtime SDK export as well as the type-only annotations.
if (typeof projector !== "function") throw new Error("Missing projector export");

function Diagnostic({ publish, kind }: Binding) {
	useLayoutEffect(() => {
		const mark: Decoration = {
			id: "1",
			target: kind === "source" ? { kind, from: 1, to: 1 } : { kind: "diff", side: "new", from: 1, to: 1 },
			card: () => <span data-probe-note="">Diagnostic</span>,
		};
		const hidden: Decoration = {
			id: "hidden",
			target: { kind: "diff", side: "new", from: 12, to: 12 },
			card: (placement) => <input data-probe-hidden={placement.kind} />,
		};
		publish({ marks: kind === "diff" ? [mark, hidden] : [mark] });
	}, [kind, publish]);
	return null;
}
function Bookmark({ publish }: Binding) {
	const [enabled, enable] = useState(true);

	useLayoutEffect(() => {
		publish({
			marks: [
				{
					id: "1",
					target: { kind: "source", from: 1, to: 1 },
					card: () => <span data-probe-bookmark="">Bookmark</span>,
				},
			],
			toolbar: (
				<button data-probe-toggle={enabled ? "on" : "off"} onClick={() => enable(!enabled)}>
					Toggle bookmark
				</button>
			),
			tool: !enabled
				? undefined
				: {
						label: "Bookmark",
						render: ({ lease }) => (
							<button data-probe-finish="" onClick={lease.finish}>
								Close bookmark
							</button>
						),
					},
		});
	}, [publish, enabled]);
	return null;
}
function Area({ publish }: Binding) {
	const [hash, setHash] = useState("");
	const [focus, go] = useState<{ page: number; hash: string }>();
	const [enabled, enable] = useState(true);
	useLayoutEffect(
		() =>
			publish({
				marks: [],
				focus,
				toolbar: (
					<>
						<button data-area-toggle={String(enabled)} onClick={() => enable(!enabled)}>
							Toggle
						</button>
						<button data-area-go="" disabled={!hash} onClick={() => go({ page: 1, hash })}>
							First
						</button>
					</>
				),
				tool: enabled
					? {
							label: "Area",
							render: ({ selection, lease }) =>
								selection.target.kind === "media" && (
									<button
										data-area-frozen={String(Object.isFrozen(selection.target.box))}
										onClick={() => {
											setHash("extract" in selection ? selection.target.hash : "");
											lease.finish();
										}}
									>
										Done
									</button>
								),
						}
					: undefined,
			}),
		[enabled, hash, focus, publish],
	);
	return null;
}
function Broken({ publish }: Binding) {
	useLayoutEffect(() => {
		const mark: Decoration = { id: "bad", apart: "stale", card: () => null };
		publish({ marks: [mark, mark] });
	}, [publish]);
	return null;
}
export default defineFacet((_host, self) =>
	collect(self, ViewerExtensions, [
		{
			id: "probe.predicate",
			accepts: (r: Resource) => {
				if (r.path.endsWith("example.ts")) throw new Error("Probe predicate failure");
				return false;
			},
		},
		{ id: "probe.area", accepts: (r: Resource) => r.path.endsWith(".pdf"), annotations: Area },
		{ id: "probe.diagnostic", accepts: (r: Resource) => !r.path.endsWith(".pdf"), annotations: Diagnostic },
		{
			id: "probe.bookmark",
			accepts: (r: Resource) => r.kind === "file" && !r.path.endsWith(".pdf"),
			annotations: Bookmark,
		},
		{
			id: "probe.duplicate",
			accepts: (r: Resource) => r.kind === "file" && !r.path.endsWith(".pdf"),
			annotations: Broken,
		},
	]),
);
