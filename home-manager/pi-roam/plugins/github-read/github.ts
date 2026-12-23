import type { JsonValue } from "@earendil-works/pi-roam/v1";

import type { Static } from "@earendil-works/pi-roam/v1";
import type { Query, ActionQuery } from "./contract.ts";
import { extraEndpoint, projectExtra, type Extra } from "./extra.ts";
import { jobLogResponse, logExcerpt } from "./logs.ts";
export type QueryInput =
  Extra | Static<typeof Query> | Static<typeof ActionQuery>;
export type Access = {
  origin: string;
  repositories: string;
  credential: string;
};

export function apiBase(origin: string) {
  if (origin === "https://github.com") return "https://api.github.com";
  if (!/^https:\/\/[a-zA-Z0-9.-]+(:[0-9]{1,5})?$/.test(origin))
    throw Error("Expected an HTTPS origin without a path");
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !url.hostname ||
    url.hostname.endsWith(".") ||
    url.hostname.endsWith(".github.com")
  )
    throw Error("Invalid GitHub origin");
  return origin + "/api/v3";
}

function validName(owner: string, repo: string) {
  return (
    typeof owner === "string" &&
    /^[a-zA-Z0-9-]{1,39}$/.test(owner) &&
    typeof repo === "string" &&
    /^[a-zA-Z0-9_.-]{1,100}$/.test(repo) &&
    !/^\.+$/.test(repo)
  );
}

export function checkAccess(access: Access) {
  apiBase(access.origin);
  if (!/^[a-zA-Z0-9_.-]{8,4096}$/.test(access.credential))
    throw Error("Invalid token format");
  // New connections use GitHub permissions; keep legacy restrictions until owner re-saves.
  if (access.repositories === "") return null;
  const names = access.repositories.trim().toLowerCase().split(/\s+/);
  for (const name of names) {
    const parts = name.split("/");
    if (parts.length !== 2 || !validName(parts[0], parts[1]))
      throw Error("Expected exact owner/repo names");
  }
  return names;
}

export function inScope(bound: string, session: string, parent: string | null) {
  return !!bound && (bound === session || bound === parent);
}

function positive(n: number, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(n) || n < 1 || n > max)
    throw new Error("Invalid GitHub number or page size");
  return n;
}

function endpoint(r: QueryInput, root: string) {
  if ("op" in r) return extraEndpoint(r, root, validName);
  if (!validName(r.owner, r.repo)) {
    throw new Error(
      "Expected a GitHub owner and repository name, not a path or URL",
    );
  }
  const base = `${root}/repos/${r.owner}/${r.repo}`;
  if ("action" in r) {
    const root = `${base}/actions`;
    const params = new URLSearchParams({
      page: String(positive(r.page ?? 1)),
      per_page: String(positive(r.limit ?? 10, 30)),
    });
    switch (r.action) {
      case "workflows":
        return `${root}/workflows?${params}`;
      case "runs": {
        const path =
          r.workflowId === undefined
            ? root
            : `${root}/workflows/${positive(r.workflowId)}`;
        if (r.branch !== undefined) params.set("branch", r.branch);
        if (r.event !== undefined) params.set("event", r.event);
        if (r.status !== undefined) params.set("status", r.status);
        if (r.headSha !== undefined) params.set("head_sha", r.headSha);
        return `${path}/runs?${params}`;
      }
      case "run":
        return `${root}/runs/${positive(r.runId ?? 0)}`;
      case "jobs":
        return `${root}/runs/${positive(r.runId ?? 0)}/jobs?${params}`;
      case "job":
        return `${root}/jobs/${positive(r.jobId ?? 0)}`;
      default:
        throw Error("Unsupported Actions operation");
    }
  }
  switch (r.kind) {
    case "repository":
      return base;
    case "issue":
      return `${base}/issues/${positive(r.number ?? 0)}`;
    case "pull":
      return `${base}/pulls/${positive(r.number ?? 0)}`;
    case "issues":
    case "pulls": {
      const state = r.state ?? "open";
      if (!["open", "closed", "all"].includes(state))
        throw new Error("Invalid state");
      return `${base}/${r.kind}?state=${state}&page=${positive(r.page ?? 1)}&per_page=${positive(r.limit ?? 10, 30)}`;
    }
    default:
      throw new Error("Unsupported GitHub operation");
  }
}

export async function readGithub(
  request: QueryInput,
  access?: Access,
): Promise<{ data: JsonValue }> {
  const legacy = access ? checkAccess(access) : null;
  if (
    legacy &&
    (("op" in request &&
      ["repositories", "org_repositories"].includes(request.op)) ||
      !legacy.includes(`${request.owner}/${request.repo}`.toLowerCase()))
  )
    throw Error("Repository not authorized");
  const root = access ? apiBase(access.origin) : "https://api.github.com";
  const extra = "op" in request ? request : undefined;
  const isLog = extra?.op === "job_logs";
  if (
    !access &&
    (isLog || extra?.op === "repositories" || extra?.op === "search_code")
  )
    throw Error("GitHub PAT required");
  const signal = AbortSignal.timeout(15000);
  let response = await fetch(endpoint(request, root), {
    method: "GET",
    redirect: isLog ? "manual" : "error",
    credentials: "omit",
    signal,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "pi-github-read/0.2.0",
      ...(access ? { Authorization: `Bearer ${access.credential}` } : {}),
      ...(root === "https://api.github.com"
        ? { "X-GitHub-Api-Version": "2022-11-28" }
        : {}),
    },
  });
  if (isLog && access)
    response = await jobLogResponse(response, access.origin, signal);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    const hint =
      response.status === 404
        ? " (not found or inaccessible)"
        : [403, 429].includes(response.status)
          ? " (access denied or rate limited)"
          : "";
    throw new Error(`GitHub HTTP ${response.status}${hint}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 1024 * 1024) {
      await reader.cancel();
      throw new Error("GitHub response exceeds 1 MiB; try a smaller limit");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  if (isLog && access)
    return { data: logExcerpt(text, extra, access.credential) };
  const raw = JSON.parse(text);
  const data = extra ? projectExtra(extra, raw) : raw;
  if (access && JSON.stringify(data).includes(access.credential))
    throw Error("Unsafe GitHub response");
  return { data };
}
