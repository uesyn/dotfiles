import {
  arr,
  bool,
  int,
  obj,
  oneOf,
  opt,
  str,
} from "@earendil-works/pi-roam/v1";

export const extraNames = [
  "job_logs",
  "pull_files",
  "pull_reviews",
  "review_comments",
  "comments",
  "file",
  "directory",
  "check_runs",
  "commits",
  "commit",
  "compare",
  "branches",
  "tags",
  "releases",
  "release",
  "tree",
  "search_issues",
  "search_code",
  "repositories",
  "org_repositories",
  "deployments",
  "deployment_statuses",
  "artifacts",
] as const;
export const allNames = [
  "repository",
  "issues",
  "issue",
  "pulls",
  "pull",
  "workflows",
  "runs",
  "run",
  "jobs",
  "job",
  ...extraNames,
] as const;
export const Feature = oneOf(...allNames);
export const Disabled = arr(Feature, { max: allNames.length });
export const Toggle = obj({ tool: Feature, on: bool() });
export const id = int({ min: 1 });
export const refName = str({ min: 1, max: 255 });
export const pathName = str({ min: 1, max: 1024 });
export const searchText = str({ min: 1, max: 200 });
export const logOptions = {
  lines: opt(int({ min: 1, max: 200 })),
  mode: opt(oneOf("tail", "errors")),
};
export const ExtraQuery = obj({
  op: oneOf(...extraNames),
  owner: opt(str({ min: 1, max: 39 })),
  repo: opt(str({ min: 1, max: 100 })),
  number: opt(id),
  jobId: opt(id),
  releaseId: opt(id),
  deploymentId: opt(id),
  runId: opt(id),
  ref: opt(refName),
  base: opt(refName),
  head: opt(refName),
  path: opt(pathName),
  query: opt(searchText),
  recursive: opt(bool()),
  page: opt(id),
  limit: opt(int({ min: 1, max: 30 })),
  ...logOptions,
});
