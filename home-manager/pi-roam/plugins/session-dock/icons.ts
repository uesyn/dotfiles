export type IconMap = Readonly<Record<string, string | null>>;

// Menu entries already supply their native icons. Add only exceptions here.
export const builtInIcons: IconMap = {
  "local.threads.changes": "💬", // Threads and Changes both register CallSplitIcon.
};
