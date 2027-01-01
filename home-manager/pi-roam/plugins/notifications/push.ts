import { lookup } from "node:dns/promises";
import { request } from "node:https";
import ipaddr from "ipaddr.js";
import push from "web-push";

// Match the original string: never allow URL-parser path normalization,
// credentials, arbitrary Google APIs, query strings or redirects.
const endpoint =
	/^https:\/\/(?:fcm\.googleapis\.com\/(?:fcm\/send|(?:preprod\/)?wp)|jmt17\.google\.com\/fcm\/send|updates\.push\.services\.mozilla\.com\/wpush\/v[12]|web\.push\.apple\.com)\/[A-Za-z0-9_:-]{16,4096}$/;
export type Subscription = { endpoint: string; keys: { auth: string; p256dh: string } };
export function subscription(value: unknown): Subscription {
	const { endpoint: url, keys } = (value ?? {}) as Subscription;
	if (
		typeof url !== "string" ||
		!endpoint.test(url) ||
		typeof keys?.auth !== "string" ||
		typeof keys.p256dh !== "string" ||
		!/^[-_a-zA-Z0-9]{22}$/.test(keys.auth) ||
		!/^[-_a-zA-Z0-9]{87}$/.test(keys.p256dh)
	)
		throw Error("invalid subscription");
	return { endpoint: url, keys: { auth: keys.auth, p256dh: keys.p256dh } };
}
export function publicAddress(address: string) {
	return ipaddr.process(address).range() === "unicast";
}
export type Keys = { subject: string; publicKey: string; privateKey: string };
export const generate = () => push.generateVAPIDKeys();

// Resolve once and pin the socket to the checked address. Keep the provider
// hostname for TLS verification. No ambient proxy or redirect handling.
export async function send(
	sub: Subscription,
	keys: Keys,
	body: string,
	authorize: () => Promise<boolean>,
	expires: number,
	signal?: AbortSignal,
) {
	signal?.throwIfAborted();
	const url = new URL(subscription(sub).endpoint);
	const ips = await lookup(url.hostname, { all: true });
	signal?.throwIfAborted();
	if (!ips.length || ips.some((i) => !publicAddress(i.address))) throw Error("address");
	const ip = ips.find((i) => i.family === 4) ?? ips[0]!;
	const options = push.generateRequestDetails(sub, body, {
		TTL: Math.max(1, Math.ceil((expires - Date.now()) / 1000)),
		vapidDetails: keys,
	});
	if (!(await authorize()) || Date.now() >= expires) return 0;
	signal?.throwIfAborted();
	const timeout = AbortSignal.timeout(12000);
	return new Promise<number>((resolve, reject) => {
		const req = request(
			{
				method: "POST",
				hostname: ip.address,
				servername: url.hostname,
				path: url.pathname,
				headers: { ...options.headers, Host: url.hostname },
				agent: false,
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			},
			(res) => {
				res.on("error", () => {});
				res.destroy();
				resolve(res.statusCode ?? 0);
			},
		);
		req.on("error", () => reject(Error("delivery failed")));
		req.end(options.body);
	});
}
