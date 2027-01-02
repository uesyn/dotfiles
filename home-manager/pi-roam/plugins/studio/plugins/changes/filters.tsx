import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { LatestRow as ReviewRow } from "../../review-sdk/latest.ts";
import styles from "./changes.module.css";

export const statuses: ReviewRow["status"][] = [
	"modified",
	"added",
	"untracked",
	"deleted",
	"renamed",
	"copied",
	"typechange",
];
export const states: ReviewRow["state"][] = ["again", "new", "unknown", "reviewed"];

export type StageFilter = "hasStaged" | "hasUnstaged" | "partlyStaged" | "conflict";
export const stages: StageFilter[] = ["hasStaged", "hasUnstaged", "partlyStaged", "conflict"];
export function matchesStage(row: ReviewRow, filter: StageFilter) {
	if (row.stage === "conflict" || filter === "conflict") return row.stage === filter;
	if (filter === "hasStaged") return !!row.stage;
	if (filter === "hasUnstaged") return row.stage !== "staged";
	return row.stage === "partial" || row.stage === "indexOnly";
}

type Filter = ReviewRow["status"] | ReviewRow["state"] | StageFilter;
export function Filters<T extends Filter>({
	items,
	counts,
	selected,
	select,
	total,
	group = "filterStatus",
	reset,
}: {
	items: T[];
	counts: Map<T, number>;
	selected: T[];
	select: (items: T[]) => void;
	total: number;
	group?: "byReview" | "filterStatus" | "byStage";
	reset?: () => void;
}) {
	const { t } = useMessages(messages);
	const label = (item: Filter) => t(item);
	const tag = (value: string) => {
		if (group === "byReview") return { "data-review-filter": value };
		if (group === "byStage") return { "data-stage-filter": value };
		return { "data-git-filter": value };
	};
	const all = !selected.length && !reset;
	return (
		<div className={styles.filters} role="group" aria-label={t(group)}>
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
