import { test } from "node:test";
import assert from "node:assert/strict";
import { readGithub, inScope } from "../github.ts";

const target = { owner: "octocat", repo: "Hello-World" };
test("only GETs approved routes without credentials or redirects", async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    paths.push(url);
    return Response.json({ id: 42 });
  });
  assert.deepEqual(await readGithub({ ...target, kind: "repository" }), {
    data: { id: 42 },
  });
  await readGithub({ ...target, kind: "issues" });
  await readGithub({ ...target, kind: "issue", number: 2 });
  await readGithub({
    ...target,
    kind: "pulls",
    state: "all",
    page: 2,
    limit: 3,
  });
  await readGithub({ ...target, kind: "pull", number: 5 });
  assert.deepEqual(
    paths,
    [
      "",
      "/issues?state=open&page=1&per_page=10",
      "/issues/2",
      "/pulls?state=all&page=2&per_page=3",
      "/pulls/5",
    ].map((p) => "https://api.github.com/repos/octocat/Hello-World" + p),
  );
});
test("reject invalid paths and parameters before network access", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected call");
  });
  for (const repo of ["..", "a/b", "%2e", "x?y", "x#y", ""]) {
    await assert.rejects(readGithub({ ...target, repo, kind: "repository" }));
  }
  await assert.rejects(readGithub({ ...target, kind: "issues", limit: 31 }));
  await assert.rejects(readGithub({ ...target, kind: "pull", number: -1 }));
  assert.equal(mock.mock.callCount(), 0);
});
test("report HTTP failures without returning body; cap response size", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("private", { status: 404 }),
  );
  const input = { ...target, kind: "repository" } as const;
  await assert.rejects(
    readGithub(input),
    /^Error: GitHub HTTP 404 \(not found or inaccessible\)$/,
  );
  mock.mock.mockImplementation(async () => new Response("x".repeat(1048577)));
  await assert.rejects(readGithub(input), /1 MiB/);
});

const access = {
  origin: "https://github.com",
  repositories: "acme/service\nme/test",
  credential: "mock-value-only",
};
test("GitHub.com and GHES use distinct fixed API roots and only the selected token", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    urls.push(url);
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer mock-value-only",
    );
    return Response.json({ private: true });
  });
  const q = {
    kind: "issue",
    owner: "Acme",
    repo: "service",
    number: 4,
  } as const;
  await readGithub(q, access);
  await readGithub(q, { ...access, origin: "https://git.example.org:8443" });
  assert.deepEqual(urls, [
    "https://api.github.com/repos/Acme/service/issues/4",
    "https://git.example.org:8443/api/v3/repos/Acme/service/issues/4",
  ]);
});
test("reject unauthorized repos, wildcards, malformed origins before fetch", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected call");
  });
  const q = { kind: "repository", owner: "me", repo: "test" } as const;
  for (const origin of [
    "http://host",
    "https://user@host",
    "https://host/path",
    "https://host?foo",
    "https://host#foo",
    "https://host/api/v3",
    "https://host:99999",
  ]) {
    await assert.rejects(readGithub(q, { ...access, origin }));
  }
  for (const repositories of [
    " ",
    "me/*",
    "me/test2",
    "user/test",
    "me/test/other",
  ])
    await assert.rejects(readGithub(q, { ...access, repositories }));
  assert.equal(mock.mock.callCount(), 0);
});
test("scope is limited to this session or its direct parent", () => {
  assert.ok(inScope("s", "s", "p"));
  assert.ok(inScope("p", "s", "p"));
  assert.ok(!inScope("other", "s", "p"));
  assert.ok(!inScope("root", "s", "p"));
  assert.ok(!inScope("", "s", null));
});
test("credential echoes never reach the tool result", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ echo: access.credential }),
  );
  await assert.rejects(
    readGithub({ kind: "repository", owner: "me", repo: "test" }, access),
    /Unsafe/,
  );
});

test("unrestricted connections defer access to GitHub without anonymous retries", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      assert.equal(
        new Headers(init.headers).get("authorization"),
        "Bearer mock-value-only",
      );
      assert.equal(init.method, "GET");
      return url.endsWith("/denied")
        ? new Response(null, { status: 403 })
        : Response.json({ private: true });
    },
  );
  const unrestricted = { ...access, repositories: "" };
  for (const owner of ["owner1", "owner2"])
    await readGithub({ owner, repo: "new", kind: "repository" }, unrestricted);
  await assert.rejects(
    readGithub(
      { owner: "owner3", repo: "denied", kind: "repository" },
      unrestricted,
    ),
    /403/,
  );
  assert.equal(mock.mock.callCount(), 3);
});

test("Actions GETs on GitHub.com and GHES: fixed paths and encoded filters", async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "error");
    urls.push(url);
    return Response.json({});
  });
  const target = { owner: "me", repo: "test" };
  const sha = "b".repeat(40);
  for (const auth of [
    undefined,
    { ...access, origin: "https://ghes.example" },
  ]) {
    const root =
      (auth ? "https://ghes.example/api/v3" : "https://api.github.com") +
      "/repos/me/test/actions";
    await readGithub({ ...target, action: "workflows" }, auth);
    await readGithub({ ...target, action: "runs", headSha: sha }, auth);
    await readGithub(
      {
        ...target,
        action: "runs",
        workflowId: 12,
        branch: "feat/a&b",
        status: "failure",
        event: "push",
        page: 2,
        limit: 3,
      },
      auth,
    );
    await readGithub({ ...target, action: "run", runId: 42 }, auth);
    await readGithub({ ...target, action: "jobs", runId: 42 }, auth);
    await readGithub({ ...target, action: "job", jobId: 123 }, auth);
    assert.deepEqual(
      urls.splice(0),
      [
        "/workflows?page=1&per_page=10",
        "/runs?page=1&per_page=10&head_sha=" + sha,
        "/workflows/12/runs?page=2&per_page=3&branch=feat%2Fa%26b&event=push&status=failure",
        "/runs/42",
        "/runs/42/jobs?page=1&per_page=10",
        "/jobs/123",
      ].map((p) => root + p),
    );
  }
  await assert.rejects(readGithub({ ...target, action: "jobs" }));
  await assert.rejects(readGithub({ ...target, action: "job", jobId: -1 }));
  await assert.rejects(
    readGithub({ ...target, action: "runs", workflowId: 1.5 }),
  );
  assert.equal(urls.length, 0);
});
