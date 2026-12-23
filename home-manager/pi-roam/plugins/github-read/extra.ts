import type { Static, JsonValue } from "@earendil-works/pi-roam/v1";
import type { ExtraQuery } from "./features.ts";
export type Extra = Static<typeof ExtraQuery>;

function segment(value?: string) {
  if (
    !value ||
    value.split("/").some((part) => !part || part === "." || part === "..") ||
    /[\\\x00-\x1f\x7f]/.test(value)
  )
    throw Error("Invalid GitHub path or ref");
  return encodeURIComponent(value);
}
function path(value?: string) {
  return (value ?? "").split("/").map(segment).join("/");
}
function id(n?: number) {
  if (!Number.isSafeInteger(n) || !n || n < 1) throw Error("Invalid GitHub ID");
  return n;
}
export function extraEndpoint(
  r: Extra,
  root: string,
  validName: (o: string, r: string) => boolean,
) {
  const page = id(r.page ?? 1),
    limit = id(r.limit ?? 10);
  if (limit > 30) throw Error("Invalid GitHub page size");
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(limit),
  });
  const list = (url: string) => `${url}?${params}`;
  if (r.op === "repositories") return list(`${root}/user/repos`);
  if (!r.owner || !validName(r.owner, "repo"))
    throw Error("Expected a GitHub owner");
  if (r.op === "org_repositories") return list(`${root}/orgs/${r.owner}/repos`);
  if (!r.repo || !validName(r.owner, r.repo))
    throw Error("Expected a GitHub repository name");
  const base = `${root}/repos/${r.owner}/${r.repo}`;
  switch (r.op) {
    case "job_logs":
      return `${base}/actions/jobs/${id(r.jobId)}/logs`;
    case "pull_files":
      return list(`${base}/pulls/${id(r.number)}/files`);
    case "pull_reviews":
      return list(`${base}/pulls/${id(r.number)}/reviews`);
    case "review_comments":
      return list(`${base}/pulls/${id(r.number)}/comments`);
    case "comments":
      return list(`${base}/issues/${id(r.number)}/comments`);
    case "file":
    case "directory": {
      const suffix = r.op === "directory" && !r.path ? "" : `/${path(r.path)}`;
      return `${base}/contents${suffix}${r.ref ? "?ref=" + segment(r.ref) : ""}`;
    }
    case "check_runs":
      return list(`${base}/commits/${segment(r.ref)}/check-runs`);
    case "commits":
      if (r.ref) params.set("sha", r.ref);
      if (r.path) params.set("path", r.path);
      return list(`${base}/commits`);
    case "commit":
      return `${base}/commits/${segment(r.ref)}`;
    case "compare":
      return list(`${base}/compare/${segment(r.base)}...${segment(r.head)}`);
    case "branches":
    case "tags":
    case "releases":
    case "deployments":
      return list(`${base}/${r.op}`);
    case "release":
      return `${base}/releases/${id(r.releaseId)}`;
    case "tree":
      return `${base}/git/trees/${segment(r.ref)}${r.recursive ? "?recursive=1" : ""}`;
    case "search_code":
    case "search_issues": {
      const q = r.query?.trim();
      if (!q || /\b(?:repo|org|user):|\bOR\b/i.test(q) || /[\r\n]/.test(q))
        throw Error(
          "Use a single repository search without repo:, user:, org: or OR",
        );
      params.set("q", `${q} repo:${r.owner}/${r.repo}`);
      return list(
        `${root}/search/${r.op === "search_code" ? "code" : "issues"}`,
      );
    }
    case "deployment_statuses":
      return list(`${base}/deployments/${id(r.deploymentId)}/statuses`);
    case "artifacts":
      return list(
        `${base}/actions${r.runId === undefined ? "" : "/runs/" + id(r.runId)}/artifacts`,
      );
    default:
      throw Error("Invalid operation");
  }
}

// Never expose temporary contents download URLs; only return decoded text files.
export function projectExtra(r: Extra, data: any): JsonValue {
  if (r.op === "directory") {
    if (!Array.isArray(data)) throw Error("Expected a directory");
    return data.map(({ name, path, type, sha, size }) => ({
      name,
      path,
      type,
      sha,
      size,
    }));
  }
  if (r.op === "file") {
    if (
      data?.type !== "file" ||
      data.encoding !== "base64" ||
      typeof data.content !== "string"
    )
      throw Error("Expected a small text file");
    const bytes = Uint8Array.from(atob(data.content), (c) => c.charCodeAt(0));
    if (bytes.includes(0)) throw Error("Binary files are not supported");
    return {
      path: data.path,
      sha: data.sha,
      size: data.size,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    };
  }
  if (r.op === "search_code" || r.op === "search_issues") {
    const expected = `${r.owner}/${r.repo}`.toLowerCase();
    for (const item of data.items) {
      const repo =
        r.op === "search_code"
          ? item.repository?.full_name
          : item.repository_url?.split("/").slice(-2).join("/");
      if (repo?.toLowerCase() !== expected)
        throw Error("Unexpected search scope");
    }
  }
  return data;
}
