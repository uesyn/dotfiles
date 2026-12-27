// Shared wire units for regions, independent of the PDF backend and of any review store.
export const MEDIA_BYTES_MAX = 32 * 1024 * 1024;
export const REGION_SCALE = 10000;
export type Box = { left: number; top: number; right: number; bottom: number };
export const isMedia = (path: string) => /\.(png|jpe?g|webp|pdf)$/i.test(path);

export function bounds(box: Box) {
	return {
		left: `${(box.left * 100) / REGION_SCALE}%`,
		top: `${(box.top * 100) / REGION_SCALE}%`,
		width: `${((box.right - box.left) * 100) / REGION_SCALE}%`,
		height: `${((box.bottom - box.top) * 100) / REGION_SCALE}%`,
	};
}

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
