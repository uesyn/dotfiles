import { useState, type CSSProperties, type ReactNode } from "react";
import layout from "./mode.module.css";

type TreePaneProps = {
	label: string;
	saved: number;
	save: (percent: number) => void;
	children: ReactNode;
};

const clamp = (n: number) => Math.max(18, Math.min(60, Math.round(n)));
export function TreePane({ label, saved, save, children }: TreePaneProps) {
	const [draft, resize] = useState<number>();
	const share = draft ?? saved;
	return (
		<>
			<div className={layout.sidebar} style={{ "--tree-width": `${share}%` } as CSSProperties}>{children}</div>
			<div className={layout.grip} role="separator" aria-orientation="vertical"
				aria-label={label}
				onDoubleClick={() => save(26)}
				onPointerDown={(event) => {
					if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={(event) => {
					if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
					const box = event.currentTarget.parentElement?.getBoundingClientRect();
					if (box?.width) resize(clamp(100 * (event.clientX - box.left) / box.width));
				}}
				onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) save(share); }}
				onLostPointerCapture={() => resize(undefined)} />
		</>
	);
}
