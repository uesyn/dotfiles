import { type SessionId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { Button, Text } from "@earendil-works/elanor-react";
import { useContext, useState, useLayoutEffect, useEffect, useRef, useMemo, type PointerEvent } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { MediaOptions } from "./contract.web.ts";
import { FileReading } from "./file-reading.ts";
import { useLoad } from "./load.ts";
import { REGION_SCALE, rectangle, bounds, type Box } from "./media.ts";
import { download, drawImage, openPdf, drawPdf, snapshot, textIn } from "./region.ts";
import { messages } from "./messages.ts";
import "./media.css";

type Target = { machine: MachineId; path: string };
export function MediaSurface({ session, machine, path, ...options }: Target & MediaOptions & { session: SessionId }) {
	const { t } = useMessages(messages);
	const files = useHeld(Files, { workspace: session, machine }, [] as const);
	const api = files.kind === "ready" ? files.held.plain : undefined;
	const request = useMemo(() => api && { api, path }, [api, path]);
	const loaded = useLoad(request, async ({ api, path }, ctx) => {
		const { url } = await api.download({ path }, ctx);
		return download(url, ctx.abortSignal, t);
	});
	if (files.kind === "unavailable") return <NotAvailable />;
	for (const result of [files, loaded]) if (result.kind === "failed") return <ErrorLine text={result.error} />;
	if (loaded.kind !== "ready" || loaded.stale) return <Text>{t("loading")}</Text>;
	return <Document key={loaded.value.hash} path={path} {...loaded.value} {...options} />;
}
function Document({ blob, ...view }: MediaOptions & { blob: Blob; hash: string; path: string }) {
	const { t } = useMessages(messages);
	const [pdf, setPdf] = useState<PDFDocumentProxy>();
	const { blocked, focus, toolbar, annotate, selectable } = view;

	const isPdf = /\.pdf$/i.test(view.path);
	const reading = useContext(FileReading);
	const [requestedPage, go] = useState(reading?.initial.page ?? 1);
	// A newer PDF at the same path may have fewer pages.
	const page = pdf ? Math.min(requestedPage, pdf.numPages) : requestedPage;
	const [box, select] = useState<Box>();
	const applied = useRef<typeof focus>(undefined);
	useEffect(() => {
		if (blocked || box || focus === applied.current) return;
		applied.current = focus;
		if (
			focus?.hash === view.hash &&
			Number.isSafeInteger(focus.page) &&
			focus.page >= 1 &&
			focus.page <= (pdf?.numPages ?? 1)
		)
			go(focus.page);
		else if (focus?.hash === view.hash && isPdf && !pdf) applied.current = undefined;
	}, [focus, blocked, box, pdf, view.hash]);
	const [zoom, setZoom] = useState(reading?.initial.zoom ?? 100);
	useLayoutEffect(() => {
		reading?.remember({ page, zoom });
	}, [reading, page, zoom]);
	const [error, fail] = useState<{ detail: string; render?: boolean }>();
	const [drawing, setDrawing] = useState<{ canvas: HTMLCanvasElement; source?: PDFPageProxy; page: number }>();
	useEffect(() => {
		if (!isPdf) return;
		const controller = new AbortController();
		const { signal } = controller;
		void openPdf(blob, signal).then(
			(doc) => {
				if (!signal.aborted) setPdf(doc);
			},
			(err) => {
				if (!signal.aborted) fail({ detail: String(err) });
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
		fail(undefined);
		setDrawing(undefined);
		void render().catch((err) => {
			if (!signal.aborted) fail({ detail: String(err), render: true });
		});
		return () => {
			controller.abort();
			source?.cleanup();
		};
	}, [blob, page, pdf, isPdf]);
	return (
		<div className="pi-review-media-source">
			<div className="pi-review-media-bar">
				{pdf && (
					<>
						<Button
							density="compact"
							aria-label={t("previous")}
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
								className="pi-review-media-pageNumber"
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
							aria-label={t("next")}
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
				{toolbar}
			</div>
			{error ? (
				<ErrorLine
					text={!error.render ? error.detail : isPdf ? t("pageFailed", page, error.detail) : t("imageFailed", error.detail)}
				/>
			) : drawing?.page === page ? (
				<Sheet
					key={page}
					box={box}
					select={select}
					hash={view.hash}
					annotate={annotate}
					selectable={selectable}
					selectionOwner={view.selectionOwner}
					{...drawing}
					zoom={zoom}
				/>
			) : (
				<Text>{t("loading")}</Text>
			)}
		</div>
	);
}

function point(e: PointerEvent<HTMLDivElement>) {
	const r = e.currentTarget.getBoundingClientRect();
	return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}
function Sheet({
	canvas,
	source,
	page,
	hash,
	zoom,
	box,
	select,
	annotate,
	selectionOwner,
	selectable = !!annotate,
}: Pick<MediaOptions, "annotate" | "selectable" | "selectionOwner"> & {
	canvas: HTMLCanvasElement;
	source?: PDFPageProxy;
	page: number;
	hash: string;
	zoom: number;
	box?: Box;
	select: (b?: Box) => void;
}) {
	const { t } = useMessages(messages);
	const [preview, setPreview] = useState<Box>();
	const [pan, setPan] = useState(false);
	const drag = useRef<{ id: number; start: ReturnType<typeof point> } | undefined>(undefined);
	const holder = useRef<HTMLDivElement>(null);
	useEffect(() => {
		holder.current?.replaceChildren(canvas);
	}, [canvas]);
	function cancel() {
		drag.current = undefined;
		setPreview(undefined);
	}
	useLayoutEffect(() => {
		cancel();
	}, [selectionOwner, selectable]);
	function finish(b?: Box) {
		cancel();
		select(b && Object.freeze({ ...b }));
	}
	const layer = annotate?.({
		page,
		hash,
		selection: box
			? {
					// Extraction closes over the immutable private box, not provider data.
					box: Object.freeze({ ...box }),
					clear: () => finish(),
					text: source ? () => textIn(source, box) : undefined,
					snapshot: (max) => snapshot(canvas, box, max, t),
				}
			: undefined,
	});
	return (
		<>
			{selectable && (
				<div className="pi-review-media-hint">
					<Button density="compact" onClick={() => setPan(!pan)}>
						{pan ? t("selectMode") : t("scrollMode")}
					</Button>
					<Text>{pan ? t("scroll") : t("drag")}</Text>
					<Button
						density="compact"
						disabled={!!box}
						onClick={() => finish({ left: 0, top: 0, right: REGION_SCALE, bottom: REGION_SCALE })}
					>
						{t("selectAll")}
					</Button>
				</div>
			)}
			<div className="pi-review-media-sheetScroll">
				<div
					className="pi-review-media-sheet"
					style={{
						width: `${zoom}%`,
						touchAction: !selectable || pan || box ? "auto" : "none",
						cursor: !selectable || pan || box ? "auto" : "crosshair",
					}}
					tabIndex={selectable ? 0 : undefined}
					aria-label={selectable ? t("selectArea") : undefined}
					onKeyDown={(e) => {
						if (e.key === "Escape") cancel();
					}}
					onPointerDown={(e) => {
						if (!selectable || pan || box || drag.current || e.button !== 0 || !e.isPrimary) return;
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
					<div ref={holder} data-viewer-media={source ? "pdf" : "image"} />
					{layer?.overlay}
					{(preview || box) && <div className="pi-review-media-outline" style={bounds((preview ?? box)!)} />}
				</div>
			</div>
			{layer?.below}
		</>
	);
}
