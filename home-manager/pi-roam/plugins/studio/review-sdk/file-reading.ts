import { createContext } from "react";

// A single mounted Explorer document owns these offsets. The outer viewport,
// the source line scroller and the media controls update independently.
export type ReadingPosition = { top: number; left: number; page: number; zoom: number };
export const FileReading = createContext<{
	initial: ReadingPosition;
	remember: (change: Partial<ReadingPosition>) => void;
} | undefined>(undefined);
