import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { DiffLinesProps, Selection } from "./diff-lines.tsx";
import type { Side } from "@earendil-works/pi-roam/v1/vcs";

export function range(side: Side, start: number, end: number, extend?: Selection): Selection {
	const prev = extend?.side === side ? extend : undefined;
	return { side, from: Math.min(start, end, prev?.from ?? start), to: Math.max(start, end, prev?.to ?? start) };
}

// The code block scrolls horizontally. Its vertical scrollport belongs to the
// enclosing file or Changes pane, not necessarily the browser window.
function scrollPort(root: HTMLElement) {
	for (let el = root.parentElement; el; el = el.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
	}
	return null;
}

export function useLineDrag({ parsed, layout, selection, onSelect }: DiffLinesProps) {
	const [preview, setPreview] = useState<Selection>();
	const badge = useRef<HTMLDivElement>(null);
	const cancel = useRef<(() => void) | null>(null);
	useLayoutEffect(() => () => cancel.current?.(), [parsed, layout]);
	function begin(event: ReactPointerEvent<HTMLDivElement>) {
		if (!event.isPrimary || event.button !== 0 || cancel.current) return;
		const root = event.currentTarget;
		const button = (event.target as Element).closest<HTMLButtonElement>("button[data-vcs-line]");
		if (!button || button.disabled || button.closest("[data-vcs-diff]") !== root) return;
		const [side, num] = button.dataset.vcsLine!.split(":") as [Side, string];
		const start = Number(num),
			extend = event.shiftKey,
			id = event.pointerId;
		// Capture on the stable container: virtualized rows can unmount mid-drag.
		event.preventDefault();
		root.setPointerCapture(id);
		const port = scrollPort(root);
		const x = event.clientX,
			initialY = event.clientY;
		let pointerX = x,
			y = initialY,
			end = start,
			frame = 0,
			active = true;
		const pick = () => range(side, start, end, extend ? selection : undefined);
		setPreview(pick());
		// Keep the counter by the pointer without rerendering the code for each pixel.
		function position() {
			if (!badge.current) return;
			badge.current.style.left = `${Math.max(4, Math.min(pointerX + 18, innerWidth - badge.current.offsetWidth - 6))}px`;
			badge.current.style.top = `${y < 50 ? y + 16 : Math.min(y - 40, innerHeight - 44)}px`;
		}
		frame = requestAnimationFrame(sample);
		function sample() {
			frame = 0;
			position();
			const bounds = root.getBoundingClientRect();
			const view = port?.getBoundingClientRect();
			const top = Math.max(0, view?.top ?? 0),
				bottom = Math.min(innerHeight, view?.bottom ?? innerHeight);
			// Project onto the starting gutter even over code or the other split half.
			const lineY = Math.min(bottom - 2, bounds.bottom - 2, Math.max(top + 2, bounds.top + 2, y));
			// Sticky headers can cover a row at the upper edge while scrolling.
			const row = document
				.elementsFromPoint(x, lineY)
				.find((el) => el.hasAttribute("data-drag-row") && root.contains(el));
			if (row) {
				const line = row.querySelector<HTMLElement>(`[data-vcs-line^="${side}:"]`);
				const n = Number(line?.dataset.vcsLine?.split(":")[1]);
				if (n && n !== end) {
					end = n;
					setPreview(pick());
				}
			}
			if (!active || !port || Math.abs(y - initialY) < 3) return;
			const delta =
				y < top + 40 && bounds.top < top
					? y - top - 40
					: y > bottom - 32 && bounds.bottom > bottom
						? y - bottom + 32
						: 0;
			if (!delta) return;
			const before = port.scrollTop;
			port.scrollTop += Math.sign(delta) * Math.min(14, Math.ceil(Math.abs(delta) / 3));
			if (port.scrollTop !== before) frame = requestAnimationFrame(sample);
		}
		function move(e: PointerEvent) {
			if (e.pointerId !== id) return;
			pointerX = e.clientX;
			y = e.clientY;
			if (!frame) frame = requestAnimationFrame(sample);
		}
		function stop() {
			active = false;
			cancelAnimationFrame(frame);
			root.removeEventListener("pointermove", move);
			root.removeEventListener("pointerup", up);
			root.removeEventListener("pointercancel", abort);
			root.removeEventListener("lostpointercapture", abort);
			window.removeEventListener("keydown", key, true);
			window.removeEventListener("blur", stop);
			if (root.hasPointerCapture(id)) root.releasePointerCapture(id);
			cancel.current = null;
			setPreview(undefined);
		}
		function abort(e: PointerEvent) {
			if (e.pointerId === id && e.target === root) stop();
		}
		function key(e: KeyboardEvent) {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				stop();
			}
		}
		function up(e: PointerEvent) {
			if (e.pointerId !== id) return;
			active = false;
			y = e.clientY;
			cancelAnimationFrame(frame);
			sample();
			stop();
			onSelect(pick(), extend);
		}
		cancel.current = stop;
		root.addEventListener("pointermove", move);
		root.addEventListener("pointerup", up);
		root.addEventListener("pointercancel", abort);
		root.addEventListener("lostpointercapture", abort);
		window.addEventListener("keydown", key, true);
		window.addEventListener("blur", stop);
	}
	return { preview, begin, badge };
}
