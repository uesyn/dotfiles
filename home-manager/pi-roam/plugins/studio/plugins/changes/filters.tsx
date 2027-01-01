import { Button } from "@earendil-works/elanor-react";
import type { ChangedFile } from "@earendil-works/pi-roam/v1/vcs";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { LatestRow as ReviewRow } from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";

export const statuses: ChangedFile["status"][] = ["modified", "added", "deleted", "renamed", "copied", "typechange"];
export const states: ReviewRow["state"][] = ["again", "new", "unknown", "reviewed"];

export function Filters<T extends ChangedFile["status"] | ReviewRow["state"]>({
	items,
	counts,
	selected,
	select,
	total,
	review = false,
	reset,
}: {
	items: T[];
	counts: Map<T, number>;
	selected: T[];
	select: (items: T[]) => void;
	total: number;
	review?: boolean;
	reset?: () => void;
}) {
	const { t } = useMessages(messages);
	const label = (item: ChangedFile["status"] | ReviewRow["state"]) => t(item);
	const tag = (value: string) => (review ? { "data-review-filter": value } : { "data-git-filter": value });
	const all = !selected.length && !reset;
	return (
		<div className={styles.filters} role="group" aria-label={t(review ? "byReview" : "filterStatus")}>
			<Button
				density="compact"
				hierarchy={all ? "secondary" : "tertiary"}
				aria-pressed={all}
				{...tag("all")}
				onClick={() => {
					select([]);
					reset?.();
				}}
			>
				{t("allFiles", total)}
			</Button>
			{items.map((item) => {
				const active = selected.includes(item);
				const count = counts.get(item) ?? 0;
				if (!active && !count) return null;
				return (
					<Button
						key={item}
						density="compact"
						hierarchy={active ? "secondary" : "tertiary"}
						aria-pressed={active}
						{...tag(item)}
						onClick={() => select(active ? selected.filter((other) => other !== item) : [...selected, item])}
					>
						{t("statusCount", label(item), count)}
					</Button>
				);
			})}
		</div>
	);
}
