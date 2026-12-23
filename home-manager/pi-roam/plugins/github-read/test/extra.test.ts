import { test } from "node:test";
import assert from "node:assert/strict";
import { readGithub } from "../github.ts";
import type { Extra } from "../extra.ts";
import { logExcerpt } from "../logs.ts";
const auth = {
  origin: "https://github.com",
  credential: "fake-credential",
  repositories: "",
};
const repo = { owner: "me", repo: "demo" };
const log = { op: "job_logs", ...repo, jobId: 17 } as const;

test("fixed GET routes for both API hosts", async (t) => {
  const paths: [Extra, string][] = [
    [{ op: "comments", number: 5 }, "issues/5/comments?"],
    [{ op: "pull_files", number: 5 }, "pulls/5/files?"],
    [{ op: "pull_reviews", number: 5 }, "pulls/5/reviews?"],
    [{ op: "review_comments", number: 5 }, "pulls/5/comments?"],
    [
      { op: "file", path: "a b/c.ts", ref: "release/x" },
      "contents/a%20b/c.ts?ref=release%2Fx",
    ],
    [{ op: "directory" }, "contents"],
    [{ op: "check_runs", ref: "main" }, "commits/main/check-runs?"],
    [{ op: "commits" }, "commits?"],
    [{ op: "commit", ref: "main" }, "commits/main"],
    [{ op: "compare", base: "main", head: "next" }, "compare/main...next?"],
    [{ op: "branches" }, "branches?"],
    [{ op: "tags" }, "tags?"],
    [{ op: "releases" }, "releases?"],
    [{ op: "release", releaseId: 5 }, "releases/5"],
    [
      { op: "tree", ref: "main", recursive: true },
      "git/trees/main?recursive=1",
    ],
    [
      { op: "search_issues", query: "is:pr" },
      "/search/issues?page=1&per_page=10&q=is%3Apr+repo%3Ame%2Fdemo",
    ],
    [
      { op: "search_code", query: "xyz" },
      "/search/code?page=1&per_page=10&q=xyz+repo%3Ame%2Fdemo",
    ],
    [{ op: "repositories" }, "/user/repos?"],
    [{ op: "org_repositories" }, "/orgs/me/repos?"],
    [{ op: "deployments" }, "deployments?"],
    [{ op: "deployment_statuses", deploymentId: 3 }, "deployments/3/statuses?"],
    [{ op: "artifacts" }, "actions/artifacts?"],
    [{ op: "artifacts", runId: 7 }, "actions/runs/7/artifacts?"],
  ];
  let actual = "";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    actual = url;
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    return Response.json(
      url.includes("/contents/")
        ? {
            type: "file",
            encoding: "base64",
            content: "SGk=",
            path: "a b/c.ts",
            size: 2,
            sha: "abc",
          }
        : url.includes("/search/")
          ? { items: [] }
          : [],
    );
  });
  for (const origin of ["https://github.com", "https://git.example"])
    for (const [op, suffix] of paths) {
      const root =
        origin === auth.origin ? "https://api.github.com" : origin + "/api/v3";
      const { data } = await readGithub(
        { ...repo, ...op },
        { ...auth, origin },
      );
      assert.equal(
        actual,
        root +
          (suffix.startsWith("/") ? "" : "/repos/me/demo/") +
          suffix +
          (suffix.endsWith("?") ? "page=1&per_page=10" : ""),
      );
      if (op.op === "file") assert.equal((data as { text: string }).text, "Hi");
    }
});
test("reject bad paths, legacy list expansion and unauthenticated log requests", async (t) => {
  const m = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected");
  });
  for (const path of ["../README.md", "/abc", "x/..", "a\\b", "x//y"])
    await assert.rejects(readGithub({ ...repo, op: "file", path }, auth));
  await assert.rejects(
    readGithub(
      { ...repo, op: "search_code", query: "repo:another/name" },
      auth,
    ),
  );
  await assert.rejects(
    readGithub({ op: "repositories" }, { ...auth, repositories: "me/demo" }),
  );
  await assert.rejects(readGithub(log));
  assert.equal(m.mock.callCount(), 0);
});
test("anonymous one-hop log download, masking before excerpt selection", async (t) => {
  let n = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    if (++n === 1) {
      assert.equal(init.redirect, "manual");
      assert.equal(
        url,
        "https://api.github.com/repos/me/demo/actions/jobs/17/logs",
      );
      return Response.redirect(
        "https://results.blob.core.windows.net/a?sig=private",
        302,
      );
    }
    assert.equal(init.headers, undefined);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    return new Response(
      "first\nAuthorization: Bearer fake\nAPI_KEY=example\n-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\nerror: " +
        auth.credential +
        "\n",
    );
  });
  const result = await readGithub({ ...log, lines: 3 }, auth);
  assert.deepEqual(result.data, {
    lines: ["[REDACTED]", "[REDACTED]", "error: [REDACTED]"],
    totalLines: 7,
    matchedLines: 7,
    truncated: true,
  });
  assert.equal(n, 2);
});
test("reject external log redirects, do not expose signed URLs", async (t) => {
  const m = t.mock.method(globalThis, "fetch", async () =>
    Response.redirect("https://not-trusted.example/file?sig=never-print", 302),
  );
  await assert.rejects(
    readGithub(log, auth),
    /^Error: GitHub log: download unavailable or redirect not trusted$/,
  );
  assert.equal(m.mock.callCount(), 1);
});
test("error-only filter, long line and count limits", () => {
  const data = logExcerpt(
    "a\nfailed test\nOK\nError: " + "a ".repeat(400),
    { ...log, mode: "errors", lines: 1 },
    auth.credential,
  );
  assert.equal(data.lines.length, 1);
  assert.equal(data.matchedLines, 2);
  assert.equal(data.lines[0].length, 501);
  assert.ok(data.truncated);
  assert.throws(() => logExcerpt("x", { ...log, lines: 201 }, auth.credential));
});
