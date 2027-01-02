import { Button } from "@earendil-works/elanor-react";
import {
	Component,
	memo,
	useCallback,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ComponentType,
	type ReactNode,
	type ReactElement,
} from "react";
import { messages } from "./messages.ts";
import { CheckIcon, ExpandMoreIcon, Menu, useComponent, useMessages } from "@earendil-works/pi-roam/v1/web";
import {
	ReviewAnnotations,
	type RenderProps,
	type ViewerExtension,
	type MediaPage,
} from "../../review-sdk/contract.web.ts";
import {
	compose,
	coordinator,
	type Binding,
	type Layer,
	type Placement,
	type Surface,
	type Edit,
	type Selection,
	type Lease,
	type Provider,
	projector,
} from "../../review-sdk/annotations.ts";
import { isMedia } from "../../review-sdk/media.ts";

// Errors in an optional contribution must not replace the document or its siblings.
export class Boundary extends Component<
	{ children: ReactNode; label: string; cancel?: () => void; fallback?: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false };
	static getDerivedStateFromError() {
		return { failed: true };
	}
	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<>
				<Unavailable label={this.props.label} cancel={this.props.cancel} />
				{this.props.fallback}
			</>
		);
	}
}
export function Unavailable({ label, cancel }: { label: string; cancel?: () => void }) {
	const { t } = useMessages(messages);
	return (
		<small role="alert">
			{t("unavailable", label)}
			{cancel && <Button density="compact" onClick={cancel}>{t("cancel")}</Button>}
		</small>
	);
}
function InvalidAnnotations({ id }: { id: string }) {
	const { t } = useMessages(messages);
	return <small role="alert">{t("invalid", id)}</small>;
}
type Registration = { id: string; Controller: ComponentType<Binding> };
type Entry = Registration & Layer & { writable: boolean; owner: Provider };
type Update = (provider: Registration, owner: Provider, layer?: Layer) => void;
type Gate = ReturnType<typeof coordinator<RenderProps>>;
const Mount = memo(function Mount({
	provider,
	gate,
	update,
	doc,
	blocked,
}: {
	provider: Registration;
	gate: Gate;
	update: Update;
	doc: RenderProps;
	blocked: boolean;
}) {
	const [binding, set] = useState<Omit<Binding, "blocked">>();
	useLayoutEffect(() => {
		const controller = new AbortController();
		// This handle is local to a single registration, even across StrictMode replay.
		let owner: Provider = { id: provider.id, writable: false };
		const { resource, session } = doc;
		const pins = new Set<() => void>();
		function pin() {
			if (controller.signal.aborted) return () => {};
			const release = doc.pin();
			const unpin = () => {
				if (pins.delete(unpin)) release();
			};
			pins.add(unpin);
			return unpin;
		}
		const signal = controller.signal;
		set({
			signal,
			browser: doc.browser,
			session,
			resource,
			pin,
			kind: resource.kind === "diff" ? "diff" : isMedia(resource.path) ? "media" : "source",
			publish: (layer) => {
				if (signal.aborted) return;
				if (owner.writable !== !!layer?.tool) {
					gate.remove(owner);
					owner = { id: provider.id, writable: !!layer?.tool };
					if (owner.writable) gate.register(owner);
				}
				update(provider, owner, layer);
			},
		});
		return () => {
			controller.abort();
			for (const unpin of pins) unpin();
			gate.remove(owner);
			update(provider, owner);
		};
	}, [provider, doc, update, gate]);
	return binding && !binding.signal.aborted ? <provider.Controller {...binding} blocked={blocked} /> : null;
});
export type Layers = {
	entries: readonly Entry[];
	writer?: Entry;
	blocked: boolean;
	focus?: Layer["focus"];
	acquire: (provider: Provider) => Lease | undefined;
	toolbar: ReactNode;
};
export function Host({
	doc,
	extensions,
	children,
}: {
	doc: RenderProps;
	extensions: ViewerExtension[];
	children: (layers: Layers) => ReactNode;
}) {
	// Pane keys this subtree by the entire route and reload count. Registration identity
	// also changes if a plugin is replaced while the same document stays mounted.
	const { t } = useMessages(messages);
	const bridge = useComponent(ReviewAnnotations);
	const previous = useRef(new Map<string, Registration>());
	const registrations = useMemo(() => {
		const list: Registration[] = bridge ? [{ id: "review", Controller: bridge }] : [];
		for (const ext of extensions)
			if (ext.annotations) list.push({ id: `extension:${ext.id}`, Controller: ext.annotations });
		return list.map((p) => {
			const before = previous.current.get(p.id);
			return before?.Controller === p.Controller ? before : p;
		});
	}, [extensions, bridge]);
	useLayoutEffect(() => {
		previous.current = new Map(registrations.map((p) => [p.id, p]));
	}, [registrations]);
	const [pins, count] = useState(0);
	const pin = useCallback(() => {
		const release = doc.pin();
		count((n) => n + 1);
		return () => {
			release();
			count((n) => n - 1);
		};
	}, [doc.pin]);
	const scope = useMemo(() => ({ ...doc, pin }), [doc, pin]);
	const gate = useMemo(() => coordinator(scope, [], pin), [scope, pin]);
	const acquire = useCallback((provider: Provider) => gate.start(provider, scope), [gate, scope]);
	// A focus object is a one-shot request, not a permanent priority claim.
	const [{ published, focus }, set] = useState<{ published: Map<Registration, Entry>; focus?: Layer["focus"] }>(() => ({
		published: new Map(),
	}));
	const update = useCallback<Update>(
		(provider, owner, layer) =>
			set((prev) => {
				const old = prev.published.get(provider);
				if (!layer && !old) return prev;
				const published = new Map(prev.published);
				if (layer) published.set(provider, { ...layer, ...provider, owner, writable: !!layer.tool });
				else published.delete(provider);
				const focus =
					layer?.focus && layer.focus !== old?.focus
						? layer.focus
						: prev.focus === old?.focus && !layer?.focus
							? undefined
							: prev.focus;
				return { published, focus };
			}),
		[],
	);
	const entries = useMemo(() => registrations.flatMap((p) => published.get(p) ?? []), [registrations, published]);
	const tools = entries.filter((e) => e.tool);
	const [chosen, choose] = useState("");
	const writer = tools.length === 1 ? tools[0] : tools.find((e) => e.id === chosen);
	const blocked = pins > 0;
	const toolbar = (
		<>
			{entries.map((e) => (
				<Boundary key={e.id} label={e.id}>
					{e.toolbar}
				</Boundary>
			))}
			{tools.length > 1 && (
				<Menu.Root>
					<Menu.Trigger
						disabled={blocked}
						render={
							<Button
								density="compact"
								hierarchy="tertiary"
								iconEnd={<ExpandMoreIcon />}
								data-viewer-tool=""
								aria-label={writer?.tool ? t("currentTool", writer.tool.label) : t("tool")}
							/>
						}
					>
						{writer?.tool?.label ?? t("selectTool")}
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner>
							<Menu.Popup>
								{[undefined, ...tools].map((entry) => (
									<Menu.Item
										key={entry?.id ?? ""}
										data-viewer-tool-option={entry?.id ?? ""}
										role="menuitemradio"
										aria-checked={writer === entry}
										icon={writer === entry ? <CheckIcon /> : <span />}
										disabled={blocked}
										onClick={() => choose(entry?.id ?? "")}
									>
										{entry?.tool?.label ?? t("noTool")}
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			)}
		</>
	);
	return (
		<>
			{registrations.map((p) => (
				<Boundary key={p.id} label={p.id}>
					<Mount provider={p} gate={gate} doc={scope} update={update} blocked={blocked} />
				</Boundary>
			))}
			{children({ entries, blocked, acquire, writer, toolbar, focus })}
		</>
	);
}

function Card({ entry, index, placement }: { entry: Entry; index: number; placement: Placement }) {
	return entry.marks[index].card(placement);
}
export function project(surface: Surface, entries: readonly Entry[], resolve = projector(surface)) {
	const { placed, rejected } = compose(
		surface,
		entries,
		new Map(entries.map((e) => [e, { surface, marks: e.marks }])),
		resolve,
	);
	const inline = new Map<number, ReactElement[]>();
	const overlay: ReactNode[] = [],
		below: ReactNode[] = [],
		apart: ReactElement[] = [];
	for (const e of entries) {
		if (rejected.includes(e.id)) {
			apart.push(<InvalidAnnotations key={e.id} id={e.id} />);
			continue;
		}
		e.marks.forEach((mark, index) => {
			const key = JSON.stringify([e.id, mark.id]);
			const placement = placed.get(key);
			if (!placement || placement.kind === "other-page") return;
			const node = (
				<Boundary key={key} label={e.id}>
					<Card entry={e} index={index} placement={placement} />
				</Boundary>
			);
			if (placement.kind === "inline") {
				const group = inline.get(placement.row) ?? [];
				group.push(node);
				inline.set(placement.row, group);
			} else if (placement.kind === "overlay") {
				overlay.push(
					<Boundary key={key} label={e.id}>
						{mark.marker}
					</Boundary>,
				);
				below.push(node);
			} else apart.push(node);
		});
	}
	return { inline, overlay, below, apart };
}
function Tool({ layer, edit }: { layer: Entry; edit: Edit }) {
	const { lease, selection } = edit;
	if (!("extract" in selection)) return layer.tool!.render(edit);
	const { snapshot, text } = selection.extract;
	// Retained callbacks must stop working when their selection is closed.
	const extract = {
		snapshot: (max: number) => {
			lease.signal.throwIfAborted();
			return snapshot(max);
		},
		text:
			text &&
			(async () => {
				lease.signal.throwIfAborted();
				const data = await text();
				lease.signal.throwIfAborted();
				return data;
			}),
	};
	return layer.tool!.render({ ...edit, selection: { ...selection, extract } });
}
export function Editor({
	layers,
	selection,
	close,
	verify,
}: {
	layers: Layers;
	selection: Selection;
	close: () => void;
	verify: Edit["verify"];
}) {
	const { acquire } = layers;
	// Never transfer an in-flight selection to a newly enabled or replacement tool.
	const [owner] = useState(() => layers.writer?.owner);
	const writer = layers.entries.find((e) => e.owner === owner);
	const [lease, set] = useState<Lease>();
	useLayoutEffect(() => {
		const active = owner && acquire(owner);
		if (!active) {
			close();
			return;
		}
		set({
			...active,
			finish: () => {
				if (active.current()) {
					active.finish();
					close();
				}
			},
		});
		return active.finish;
	}, [owner, acquire, close]);
	useLayoutEffect(() => {
		if (!writer) close();
	}, [writer, close]);
	return lease && writer && lease.current() ? (
		<Boundary label={writer.id} cancel={lease.finish}>
			<Tool layer={writer} edit={{ selection, lease, verify }} />
		</Boundary>
	) : null;
}
function AreaEditor({ layers, page }: { layers: Layers; page: MediaPage }) {
	const [selection] = useState(() => page.selection!);
	const { box, text, snapshot } = selection;
	return (
		<Editor
			layers={layers}
			close={selection.clear}
			verify={async () => {}}
			selection={{ target: { kind: "media", box, page: page.page, hash: page.hash }, extract: { text, snapshot } }}
		/>
	);
}
export function mediaOptions({ resource, session }: RenderProps, layers: Layers) {
	if (resource.kind !== "file") return {};
	return {
		toolbar: layers.toolbar,
		blocked: layers.blocked,
		focus: layers.focus,
		selectionOwner: layers.writer?.owner,
		selectable: !!layers.writer && !layers.blocked,
		annotate: (page: MediaPage) => {
			const { overlay, below, apart } = project(
				{ kind: "media", session, resource, page: page.page, hash: page.hash },
				layers.entries,
			);
			return {
				overlay,
				below: (
					<>
						{page.selection && <AreaEditor layers={layers} page={page} />}
						{below}
						{apart}
					</>
				),
			};
		},
	};
}
