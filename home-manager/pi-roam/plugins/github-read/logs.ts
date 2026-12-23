import type { Extra } from "./extra.ts";

// Follow at most one trusted HTTPS redirect. No API headers, credentials or URL in results/errors.
export async function jobLogResponse(
  response: Response,
  origin: string,
  signal: AbortSignal,
) {
  if (response.status !== 302) return response;
  await response.body?.cancel();
  try {
    const location = response.headers.get("location");
    if (!location) throw Error();
    const url = new URL(location, origin);
    const trusted =
      origin === "https://github.com"
        ? !url.port &&
          (url.hostname.endsWith(".blob.core.windows.net") ||
            url.hostname.endsWith(".actions.githubusercontent.com") ||
            url.hostname === "objects.githubusercontent.com")
        : url.origin === origin;
    if (!trusted || url.protocol !== "https:" || url.username || url.password)
      throw Error();
    return await fetch(url.href, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });
  } catch {
    throw Error("GitHub log: download unavailable or redirect not trusted");
  }
}

export function logExcerpt(text: string, r: Extra, credential: string) {
  const limit = r.lines ?? 80;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
    throw Error("Invalid log limit");
  if (text.includes("\0") || text.includes("\ufffd"))
    throw Error("GitHub log: expected UTF-8 text");
  const clean = text
    .split(credential)
    .join("[REDACTED]")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .split(credential)
    .join("[REDACTED]");
  const lines: string[] = [];
  let key = false;
  for (const line of clean.split("\n")) {
    if (/-----BEGIN .*PRIVATE KEY/.test(line)) key = true;
    const sensitive =
      key ||
      line.length > 8192 ||
      /authorization|cookie|bearer\s|(?:password|passwd|token|secret|credential|api[_-]?key|access[_-]?key|private[_-]?key|signature|\bsig)\b["']?\s*[:=]|::add-mask::|(?:password|token|secret|passwd|api[_-]?key)\s+\S+|\b(?:gh[pousr]_|github_pat_|AKIA|ASIA|sk-)|eyJ[\w-]+\.[\w-]+\.|:\/\/[^/\s]+@|https?:\/\/\S+\?|[a-zA-Z0-9+/_=-]{40,}/i.test(
        line,
      );
    if (/-----END .*PRIVATE KEY/.test(line)) key = false;
    lines.push(sensitive ? "[REDACTED]" : line);
  }
  if (lines.at(-1) === "") lines.pop();
  const selected: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (
      r.mode === "errors" &&
      !/error|failed|failure|fatal|panic|exception/i.test(lines[i])
    )
      continue;
    selected.push(lines[i]);
  }
  const result = selected
    .slice(-limit)
    .map((line) => (line.length > 500 ? line.slice(0, 500) + "…" : line));
  return {
    lines: result,
    totalLines: lines.length,
    matchedLines: selected.length,
    truncated:
      selected.length > limit ||
      selected.slice(-limit).some((l) => l.length > 500),
  };
}
