import { bool, lit, obj, str, union, type Static } from "@earendil-works/pi-roam/v1";
import { createHash } from "node:crypto";
import { REVIEW_BYTES_MAX, type Content } from "../../review-sdk/latest.ts";
export const storageId = (key: string) => createHash("sha256").update(key).digest("hex");
export const Version = union([
	obj({ kind: lit("file"), digest: str({ min: 64, max: 64 }), executable: bool() }),
	obj({ kind: lit("deleted") }),
]);
export type Version = Static<typeof Version>;
// Fail closed on data a text viewer cannot reproduce. The reader must also
// reject a lossy decode, a truncated read and unsupported file kinds upstream.
export function snapshotVersion(snapshot: Content): Version | undefined {
	if (snapshot.kind === "deleted") return { kind: "deleted" };
	if (
		snapshot.text.includes("\0") ||
		Buffer.byteLength(snapshot.text) > REVIEW_BYTES_MAX ||
		Buffer.from(snapshot.text).toString() !== snapshot.text
	)
		return undefined;
	return {
		kind: "file",
		digest: createHash("sha256").update(snapshot.text).digest("hex"),
		executable: snapshot.executable,
	};
}
