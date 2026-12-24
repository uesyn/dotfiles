import { plugin } from "@earendil-works/pi-roam/v1";

// These names identify the existing Chord tables, transcript entries and tool grants.
// Changing them would hide saved reviews and reset per-workspace tool restrictions.
export const persisted = plugin("local.code-threads");
