import type { Transport, TransportEvents } from "@earendil-works/pi-roam/v1/worker";
export function gondolinTransport(
	socketPath: string,
	daemonPath: string,
	token: string,
	events: TransportEvents,
	signal: AbortSignal,
): Promise<Transport>;
