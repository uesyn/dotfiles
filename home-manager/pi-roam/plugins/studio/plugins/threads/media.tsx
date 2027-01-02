import { Checkbox, Text } from "@earendil-works/elanor-react";
import { lastName, parentPath } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { MediaSelection } from "../../review-sdk/contract.web.ts";
import { clip } from "./budget.ts";
import { messages } from "./messages.ts";
import { useLoad } from "../../review-sdk/load.ts";
import { SNAPSHOT_MAX, type Comment } from "./contract.ts";
import { CommentForm, type Review } from "./comments.tsx";
import styles from "./vcs.module.css";

export type RegionFocus = { comment: Comment["comment"]; region: NonNullable<Comment["anchor"]["region"]> };

export function SelectionForm({
	box,
	text: extract,
	signal,
	clear,
	snapshot,
	page,
	hash,
	machine,
	path,
	review,
}: MediaSelection & {
	machine: MachineId;
	path: string;
	review: Review;
	page: number;
	hash: string;
	signal: AbortSignal;
}) {
	const { t } = useMessages(messages);
	const [attach, setAttach] = useState(false);
	const quote = useLoad(extract ? box : undefined, async () => clip(await extract!(), 480));
	const text = quote.kind === "ready" && !quote.stale ? quote.value : "";
	return (
		<CommentForm
			options={(locked) => {
				if (!extract) return null;
				if (quote.kind === "failed") return <ErrorLine text={t("quoteFailed")} />;
				if (quote.kind === "loading" || quote.stale)
					return <Text className={styles.note} role="status">{t("extracting")}</Text>;
				if (!text) return <Text className={styles.note}>{t("noQuote")}</Text>;
				return (
					<label className={styles.attach}>
						<Checkbox.Root disabled={locked} checked={attach} onCheckedChange={setAttach}>
							<Checkbox.Indicator />
						</Checkbox.Root>{" "}
						{t("includeText", text)}
					</label>
				);
			}}
			label={t("askArea")}
			heading={t("shareArea", page)}
			review={review}
			onClose={clear}
			onSave={async (body, ctx) => {
				signal.throwIfAborted();
				return review.source(
					{
						machine,
						root: parentPath(path)!,
						body,
						anchor: { path: lastName(path), side: "new", line: page, endLine: page, quote: [attach ? text : ""] },
						selection: { region: { ...box, page, hash }, data: snapshot(SNAPSHOT_MAX) },
					},
					ctx,
				);
			}}
		/>
	);
}
