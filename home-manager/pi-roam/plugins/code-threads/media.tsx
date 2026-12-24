import { appendedPath, lastName, parentPath, type FolderPath, type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Button, Text } from "@earendil-works/elanor-react";
import { use, useMemo, useState, useEffect, useRef, type PointerEvent } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { messages } from "./messages.ts";
import { useLoad } from "./load.ts";
import { Vcs, REGION_SCALE, SNAPSHOT_MAX, type Comment } from "./contract.ts";
import { threadsOf } from "./anchors.ts";
import { CommentForm, ThreadCard, type Review } from "./comments.tsx";
import { Batch, RegionNavigation } from "./batch.tsx";
import { download, drawImage, openPdf, drawPdf, rectangle, snapshot, textIn, type Box } from "./region.ts";
import styles from "./vcs.module.css";

export type RegionFocus = { comment: Comment["comment"]; region: NonNullable<Comment["anchor"]["region"]> };
type Target = { machine: MachineId; path: string; focus?: RegionFocus };
type DocumentView = Target & {
	review: Review;
	comments: readonly Comment[];
	hash: string;
};

export function Media({ session, ...target }: Target & { session: SessionId }) {
	const { t } = useMessages(messages);
	const files = useHeld(Files, { workspace: session, machine: target.machine }, [] as const);
	const hold = useHeld(Vcs, { session }, ["comments"] as const);
	const loaded = useLoad(files.kind === "ready" ? files.held.plain : undefined, async (api, ctx) => {
		const { url } = await api.download({ path: target.path }, ctx);
		return download(url, ctx.abortSignal);
	});
	if (files.kind === "unavailable" || hold.kind === "unavailable") return <NotAvailable />;
	for (const result of [files, hold, loaded]) if (result.kind === "failed") return <ErrorLine text={result.error} />;
	if (files.kind !== "ready" || hold.kind !== "ready" || loaded.kind !== "ready" || loaded.stale)
		return <Text>{t("loading")}</Text>;
	return (
		<Document
			key={loaded.value.hash}
			{...target}
			{...loaded.value}
			review={hold.held.plain}
			comments={hold.held.data.comments.rows}
		/>
	);
}

function Document({ blob, ...view }: DocumentView & { blob: Blob }) {
	const { t } = useMessages(messages);
	const [pdf, setPdf] = useState<PDFDocumentProxy>();
	const blocked = use(RegionNavigation)?.blocked;
	const target = view.focus?.region;
	const initialPage = target?.hash === view.hash ? target.page : 1;
	const [page, go] = useState(initialPage);
	const [box, select] = useState<Box>();
	useEffect(() => {
		if (view.focus) {
			select(undefined);
			go(initialPage);
		}
	}, [view.focus, initialPage]);
	const [zoom, setZoom] = useState(100);
	const [error, fail] = useState("");
	const [drawing, setDrawing] = useState<{ canvas: HTMLCanvasElement; source?: PDFPageProxy; page: number }>();
	const isPdf = /\.pdf$/i.test(view.path);
	useEffect(() => {
		if (!isPdf) return;
		const controller = new AbortController();
		const { signal } = controller;
		void openPdf(blob, signal).then(
			(doc) => {
				if (!signal.aborted) setPdf(doc);
			},
			(err) => {
				if (!signal.aborted) fail(String(err));
			},
		);
		return () => controller.abort();
	}, [blob, isPdf]);
	useEffect(() => {
		if (isPdf && !pdf) return;
		const controller = new AbortController();
		const { signal } = controller;
		let source: PDFPageProxy | undefined;
		async function render() {
			source = await pdf?.getPage(page);
			const canvas = source ? await drawPdf(source, signal) : await drawImage(blob);
			if (!signal.aborted) setDrawing({ canvas, source, page });
		}
		fail("");
		setDrawing(undefined);
		void render().catch((err) => {
			if (!signal.aborted) fail(`Cannot render ${isPdf ? `PDF page ${page}` : "image"}: ${String(err)}`);
		});
		return () => {
			controller.abort();
			source?.cleanup();
		};
	}, [blob, page, pdf, isPdf]);
	return (
		<div className={styles.source}>
			<div className={`${styles.bar} ${styles.mediaBar}`}>
				{pdf && (
					<>
						<Button
							density="compact"
							aria-label={t("previousPage")}
							disabled={blocked || page === 1}
							onClick={() => go(page - 1)}
						>
							‹
						</Button>
						<form
							key={page}
							onSubmit={(e) => {
								e.preventDefault();
								const next = Number(new FormData(e.currentTarget).get("page"));
								if (!blocked && Number.isInteger(next) && next > 0 && next <= pdf.numPages) go(next);
							}}
						>
							<input
								name="page"
								type="number"
								className={styles.pageNumber}
								min={1}
								max={pdf.numPages}
								defaultValue={page}
								onBlur={(e) => {
									e.currentTarget.value = String(page);
								}}
								onKeyDown={(e) => {
									if (e.key === "Escape") e.currentTarget.blur();
								}}
								disabled={blocked}
								aria-label={t("page")}
							/>{" "}
							/ {pdf.numPages}
						</form>
						<Button
							density="compact"
							aria-label={t("nextPage")}
							disabled={blocked || page >= pdf.numPages}
							onClick={() => go(page + 1)}
						>
							›
						</Button>
					</>
				)}
				<Button density="compact" aria-label={t("zoomOut")} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
					−
				</Button>
				<Button density="compact" onClick={() => setZoom(100)}>
					{zoom}%
				</Button>
				<Button density="compact" aria-label={t("zoomIn")} disabled={zoom >= 400} onClick={() => setZoom(zoom + 25)}>
					+
				</Button>
				<Batch comments={view.comments} review={view.review} />
			</div>
			{error ? (
				<ErrorLine text={error} />
			) : drawing?.page === page ? (
				<Sheet key={page} box={box} select={select} {...view} {...drawing} zoom={zoom} />
			) : (
				<Text>{t("loading")}</Text>
			)}
		</div>
	);
}

function bounds(box: Box) {
	return {
		left: `${(box.left * 100) / REGION_SCALE}%`,
		top: `${(box.top * 100) / REGION_SCALE}%`,
		width: `${((box.right - box.left) * 100) / REGION_SCALE}%`,
		height: `${((box.bottom - box.top) * 100) / REGION_SCALE}%`,
	};
}
function point(e: PointerEvent<HTMLDivElement>) {
	const r = e.currentTarget.getBoundingClientRect();
	return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}
function Sheet({
	canvas,
	focus,
	source,
	page,
	zoom,
	comments,
	hash,
	machine,
	path,
	review,
	box,
	select,
}: DocumentView & {
	box?: Box;
	select: (b?: Box) => void;
	canvas: HTMLCanvasElement;
	source?: PDFPageProxy;
	page: number;
	zoom: number;
}) {
	const { t } = useMessages(messages);
	const [preview, setPreview] = useState<Box>();
	const [attach, setAttach] = useState(false);
	const [pan, setPan] = useState(false);
	const drag = useRef<{ id: number; start: ReturnType<typeof point> } | undefined>(undefined);
	const holder = useRef<HTMLDivElement>(null);
	const focused = useRef<HTMLButtonElement>(null);
	const cards = useRef(new Map<string, HTMLDivElement>());
	useEffect(() => {
		holder.current?.replaceChildren(canvas);
	}, [canvas]);
	useEffect(() => {
		const target = focused.current;
		if (!target) return;
		// Allow the closing review sheet to restore focus to its trigger first.
		const frame = requestAnimationFrame(() => {
			target.focus({ preventScroll: true });
			target.scrollIntoView({ block: "center", inline: "center" });
		});
		return () => cancelAnimationFrame(frame);
	}, [focus]);
	const threads = useMemo(
		() =>
			threadsOf(comments).filter(
				({ start: { anchor: a } }) => a.region && a.machine === machine && appendedPath(a.root, a.path) === path,
			),
		[comments, machine, path],
	);
	const here = useMemo(
		() =>
			threads.filter(({ start }) => {
				const region = start.anchor.region;
				return region?.hash === hash && region.page === page;
			}),
		[threads, hash, page],
	);
	const outdated = useMemo(() => threads.filter(({ start }) => start.anchor.region?.hash !== hash), [threads, hash]);
	const quote = useLoad(source ? box : undefined, (b) => textIn(source!, b));
	const text = quote.kind === "ready" && !quote.stale ? quote.value : "";
	function cancel() {
		drag.current = undefined;
		setPreview(undefined);
	}
	function finish(b?: Box) {
		cancel();
		setAttach(false);
		select(b);
	}
	return (
		<>
			<div className={styles.mediaHint}>
				<Button density="compact" onClick={() => setPan(!pan)}>
					{pan ? t("selectArea") : t("scrollMode")}
				</Button>
				<Text>{pan ? t("scrollHint") : t("dragHint")}</Text>
				<Button
					density="compact"
					disabled={!!box}
					onClick={() => finish({ left: 0, top: 0, right: REGION_SCALE, bottom: REGION_SCALE })}
				>
					{t("selectAll")}
				</Button>
			</div>
			<div className={styles.sheetScroll}>
				<div
					className={styles.sheet}
					style={{
						width: `${zoom}%`,
						touchAction: pan || box ? "auto" : "none",
						cursor: pan || box ? "auto" : "crosshair",
					}}
					tabIndex={0}
					aria-label={t("areaLabel")}
					onKeyDown={(e) => {
						if (e.key === "Escape") cancel();
					}}
					onPointerDown={(e) => {
						if (pan || box || drag.current || e.button !== 0 || !e.isPrimary) return;
						e.preventDefault();
						e.currentTarget.focus({ preventScroll: true });
						e.currentTarget.setPointerCapture(e.pointerId);
						drag.current = { id: e.pointerId, start: point(e) };
					}}
					onPointerMove={(e) => {
						if (drag.current?.id === e.pointerId) setPreview(rectangle(drag.current.start, point(e)));
					}}
					onLostPointerCapture={cancel}
					onPointerCancel={cancel}
					onPointerUp={(e) => {
						if (drag.current?.id !== e.pointerId) return;
						const b = rectangle(drag.current.start, point(e));
						const rect = e.currentTarget.getBoundingClientRect();
						const minDrag = 4 * REGION_SCALE; // Four screen pixels on each axis, regardless of zoom.
						if ((b.right - b.left) * rect.width < minDrag || (b.bottom - b.top) * rect.height < minDrag)
							return cancel();
						finish(b);
					}}
				>
					<div ref={holder} data-threads-media={source ? "pdf" : "image"} />
					{here.map(({ start }, i) => (
						<div
							key={start.comment}
							className={styles.outline}
							style={bounds(start.anchor.region!)}
							data-state={start.state}
						>
							<button
								type="button"
								ref={start.comment === focus?.comment ? focused : undefined}
								title={start.body}
								onPointerDown={(e) => e.stopPropagation()}
								onClick={() => cards.current.get(start.comment)?.scrollIntoView({ block: "center" })}
							>
								{i + 1}
							</button>
						</div>
					))}
					{(preview || box) && <div className={styles.outline} style={bounds((preview ?? box)!)} />}
				</div>
			</div>
			{box && (
				<CommentForm
					options={(locked) =>
						text && (
							<label className={styles.attach}>
								<input
									type="checkbox"
									disabled={locked}
									checked={attach}
									onChange={(e) => setAttach(e.target.checked)}
								/>{" "}
								{t("includeText")} {text}
							</label>
						)
					}
					label={t("askArea")}
					heading={t("shareArea", page)}
					review={review}
					onClose={() => finish()}
					onSave={async (body, ctx) => {
						return review.source(
							{
								machine,
								root: parentPath(path)! as FolderPath,
								body,
								anchor: { path: lastName(path), side: "new", line: page, endLine: page, quote: [attach ? text : ""] },
								selection: { region: { ...box, page, hash }, data: snapshot(canvas, box, SNAPSHOT_MAX) },
							},
							ctx,
						);
					}}
				/>
			)}
			{here.map((thread, i) => (
				<div
					key={thread.start.comment}
					ref={(el) => {
						if (el) cards.current.set(thread.start.comment, el);
						else cards.current.delete(thread.start.comment);
					}}
				>
					<Text>#{i + 1}</Text>
					<ThreadCard thread={thread} review={review} />
				</div>
			))}
			{outdated.map((thread) => (
				<ThreadCard key={thread.start.comment} thread={thread} apart="outdated" review={review} />
			))}
		</>
	);
}
