import { getDocument } from "./generated/pdf.mjs";
import { clip } from "./budget.ts";
import { MEDIA_BYTES_MAX, REGION_SCALE, type Region } from "./contract.ts";
import type { PDFPageProxy } from "pdfjs-dist";

const MAX_IMAGE_EDGE = 3200;
const MAX_PDF_EDGE = 2800;
const MAX_PDF_IMAGE_PIXELS = 32_000_000;
const SNAPSHOT_EDGES = [1600, 1200, 800, 512];

export const mediaExtensions = ["png", "jpg", "jpeg", "webp", "pdf"];
export type Box = Pick<Region, "left" | "top" | "right" | "bottom">;
type Point = { x: number; y: number };

export function rectangle(a: Point, b: Point): Box {
	const edge = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * REGION_SCALE);
	return {
		left: edge(Math.min(a.x, b.x)),
		top: edge(Math.min(a.y, b.y)),
		right: edge(Math.max(a.x, b.x)),
		bottom: edge(Math.max(a.y, b.y)),
	};
}

export async function download(url: string, signal?: AbortSignal) {
	const response = await fetch(url, { signal });
	if (!response.ok || !response.body) throw new Error("Could not download the file.");
	const reader = response.body.getReader();
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > MEDIA_BYTES_MAX) {
			await reader.cancel();
			throw new Error("Open an image or PDF up to 32 MiB.");
		}
		chunks.push(value);
	}
	const blob = new Blob(chunks);
	if (!crypto.subtle) throw new Error("Open Pi over HTTPS or localhost to review images and PDFs.");
	const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
	const hash = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
	return { blob, hash };
}

function surface(w: number, h: number, limit: number) {
	const scale = Math.min(1, limit / Math.max(w, h));
	const canvas = document.createElement("canvas");
	canvas.width = Math.max(1, Math.round(w * scale));
	canvas.height = Math.max(1, Math.round(h * scale));
	return canvas;
}

export async function drawImage(blob: Blob) {
	const bitmap = await createImageBitmap(blob);
	try {
		const canvas = surface(bitmap.width, bitmap.height, MAX_IMAGE_EDGE);
		const context = canvas.getContext("2d")!;
		context.fillStyle = "white";
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return canvas;
	} finally {
		bitmap.close();
	}
}

export async function openPdf(blob: Blob, signal: AbortSignal) {
	// Use PDF.js's bundled main-thread handler. No CDN, blob worker or change to Pi's CSP.
	const data = await blob.arrayBuffer();
	signal.throwIfAborted();
	const task = getDocument({
		data,
		useWasm: false,
		useWorkerFetch: false,
		maxImageSize: MAX_PDF_IMAGE_PIXELS,
		stopAtErrors: true,
	});
	signal.addEventListener("abort", () => void task.destroy(), { once: true });
	return task.promise;
}

export async function drawPdf(page: PDFPageProxy, signal: AbortSignal) {
	const unit = page.getViewport({ scale: 1 });
	const viewport = page.getViewport({ scale: Math.min(4, MAX_PDF_EDGE / Math.max(unit.width, unit.height)) });
	const canvas = surface(viewport.width, viewport.height, MAX_PDF_EDGE);
	signal.throwIfAborted();
	const task = page.render({ canvas, viewport });
	const cancel = () => task.cancel();
	signal.addEventListener("abort", cancel, { once: true });
	try {
		await task.promise;
		return canvas;
	} finally {
		signal.removeEventListener("abort", cancel);
	}
}

// PDF text may include invisible content. Offer only whole, horizontal runs inside
// the selection, and let the person inspect the quote before opting in.
export async function textIn(page: PDFPageProxy, box: Box) {
	const viewport = page.getViewport({ scale: 1 });
	const { items } = await page.getTextContent();
	let text = "";
	for (const item of items) {
		if (!("str" in item) || item.dir === "ttb") continue;
		const [a, b, , , x, y] = item.transform;
		if (b !== 0 || a <= 0) continue;
		const [x1, y1] = viewport.convertToViewportPoint(x, y);
		const [x2, y2] = viewport.convertToViewportPoint(x + item.width, y + item.height);
		if (
			Math.min(x1, x2) >= (box.left * viewport.width) / REGION_SCALE &&
			Math.max(x1, x2) <= (box.right * viewport.width) / REGION_SCALE &&
			Math.min(y1, y2) >= (box.top * viewport.height) / REGION_SCALE &&
			Math.max(y1, y2) <= (box.bottom * viewport.height) / REGION_SCALE
		) {
			text += item.str + (item.hasEOL ? "\n" : " ");
			if (text.length >= 480) break;
		}
	}
	return clip(text.trim(), 480);
}

export function snapshot(canvas: HTMLCanvasElement, box: Box, max: number) {
	const x = Math.round((box.left * canvas.width) / REGION_SCALE),
		y = Math.round((box.top * canvas.height) / REGION_SCALE);
	const w = Math.round((box.right * canvas.width) / REGION_SCALE) - x,
		h = Math.round((box.bottom * canvas.height) / REGION_SCALE) - y;
	if (w < 1 || h < 1) throw new Error("Select a larger area.");
	for (const limit of SNAPSHOT_EDGES) {
		const crop = surface(w, h, limit);
		crop.getContext("2d")!.drawImage(canvas, x, y, w, h, 0, 0, crop.width, crop.height);
		const data = crop.toDataURL("image/jpeg", 0.9).split(",")[1];
		if (data && data.length <= max) return data;
	}
	throw new Error("Select a smaller area.");
}
