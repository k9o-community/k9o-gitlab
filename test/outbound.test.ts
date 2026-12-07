import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  mergeRequestComment,
  pipelineTrigger,
  pipelineGetStatus,
  getMergeRequest,
  createMergeRequest,
  updateMergeRequest,
  mergeMergeRequest,
  createIssue,
  updateIssue,
  createRelease,
  getProject,
  type GitLabMergeRequest,
  type GitLabIssue,
  refusingSender,
  GITLAB_API_ROLE,
  MAX_COMMENT_LENGTH,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "../src/outbound.ts";
import * as main from "../src/main.ts";
import { ExtensionError } from "../src/error.ts";

type Call = { role: string; request: SenderRequest };

function fakeSender(
  res: Partial<SenderResponse> | ((r: SenderRequest) => Partial<SenderResponse>),
): { sender: AuthenticatedSender; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    sender: {
      async send(role, request) {
        calls.push({ role, request });
        const r = typeof res === "function" ? res(request) : res;
        return { status: 200, headers: {}, body: "", ...r };
      },
    },
  };
}

const json = (v: unknown) => JSON.stringify(v);

async function code(p: Promise<unknown>): Promise<ExtensionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ExtensionError);
    return e as ExtensionError;
  }
  throw new Error("expected rejection");
}

const PIPE = {
  id: 77,
  project_id: 12,
  status: "running",
  ref: "main",
  sha: "abc123",
  web_url: "https://gitlab.example/g/p/-/pipelines/77",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:01:00Z",
};

describe("mergeRequestComment", () => {
  test("request shape with numeric project id", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json({ id: 9, body: "hi", created_at: "t" }) });
    const out = await mergeRequestComment({ projectId: 12, mergeRequestIid: 5, body: "hi" }, sender);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.role).toBe(GITLAB_API_ROLE);
    expect(GITLAB_API_ROLE).toBe("gitlab_api");
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/api/v4/projects/12/merge_requests/5/notes");
    expect(r.headers).toEqual({ Accept: "application/json", "Content-Type": "application/json" });
    expect(JSON.parse(r.body!)).toEqual({ body: "hi" });
    expect(Object.keys(r.headers!).map((h) => h.toLowerCase())).not.toContain("authorization");
    expect(out).toEqual({ noteId: 9, body: "hi", createdAt: "t" });
  });

  test("project path is one encoded segment", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json({ id: 1, body: "x" }) });
    const out = await mergeRequestComment(
      { projectPath: "group/sub/proj", mergeRequestIid: "3", body: "x" },
      sender,
    );
    expect(calls[0]!.request.url).toBe("/api/v4/projects/group%2Fsub%2Fproj/merge_requests/3/notes");
    expect(out.createdAt).toBeNull();
  });

  test("validation rejections make no call", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: "{}" });
    const bad: Array<Parameters<typeof mergeRequestComment>[0]> = [
      { projectId: 0, mergeRequestIid: 1, body: "x" },
      { projectId: 1.5, mergeRequestIid: 1, body: "x" },
      { projectId: "1; drop", mergeRequestIid: 1, body: "x" },
      { projectId: 1, mergeRequestIid: 0, body: "x" },
      { projectId: 1, mergeRequestIid: -2, body: "x" },
      { projectId: 1, mergeRequestIid: "abc", body: "x" },
      { projectId: 1, mergeRequestIid: 1, body: "" },
      { projectId: 1, mergeRequestIid: 1, body: "   " },
      { projectPath: "", mergeRequestIid: 1, body: "x" },
      { projectPath: "a/../b", mergeRequestIid: 1, body: "x" },
      { projectPath: "../etc", mergeRequestIid: 1, body: "x" },
      { projectPath: "a/b\u0000", mergeRequestIid: 1, body: "x" },
      { projectPath: "a\nb", mergeRequestIid: 1, body: "x" },
      { projectPath: "a//b", mergeRequestIid: 1, body: "x" },
      { projectPath: "/a/b", mergeRequestIid: 1, body: "x" },
      { projectPath: "a/%2e%2e/b", mergeRequestIid: 1, body: "x" },
      { projectId: 1, projectPath: "a/b", mergeRequestIid: 1, body: "x" } as never,
      { mergeRequestIid: 1, body: "x" } as never,
    ];
    for (const p of bad) {
      expect((await code(mergeRequestComment(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });

  test("body length cap is inclusive at 1,000,000", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json({ id: 1, body: "" }) });
    await mergeRequestComment(
      { projectId: 1, mergeRequestIid: 1, body: "a".repeat(MAX_COMMENT_LENGTH) },
      sender,
    );
    expect(calls).toHaveLength(1);
    const e = await code(
      mergeRequestComment(
        { projectId: 1, mergeRequestIid: 1, body: "a".repeat(MAX_COMMENT_LENGTH + 1) },
        sender,
      ),
    );
    expect(e.code).toBe("GITLAB_VALIDATION_ERROR");
    expect(calls).toHaveLength(1);
  });

  test("204 / empty success body is a typed error, not a crash", async () => {
    const { sender } = fakeSender({ status: 204 });
    expect((await code(mergeRequestComment({ projectId: 1, mergeRequestIid: 1, body: "x" }, sender))).code).toBe(
      "GITLAB_API_ERROR",
    );
  });
});

describe("pipelineTrigger", () => {
  test("request shape with variables", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(PIPE) });
    const out = await pipelineTrigger(
      { projectPath: "g/p", ref: "main", variables: { A: "1", B: "two" } },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/api/v4/projects/g%2Fp/pipeline");
    expect(JSON.parse(r.body!)).toEqual({
      ref: "main",
      variables: [
        { key: "A", value: "1", variable_type: "env_var" },
        { key: "B", value: "two", variable_type: "env_var" },
      ],
    });
    expect(out).toEqual({
      pipelineId: 77,
      projectId: 12,
      status: "running",
      ref: "main",
      sha: "abc123",
      webUrl: PIPE.web_url,
      createdAt: PIPE.created_at,
      updatedAt: PIPE.updated_at,
    });
  });

  test("variables omitted when none", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(PIPE) });
    await pipelineTrigger({ projectId: 3, ref: "dev" }, sender);
    expect(JSON.parse(calls[0]!.request.body!)).toEqual({ ref: "dev" });
  });

  test("validation rejections make no call", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(PIPE) });
    const bad: Array<Parameters<typeof pipelineTrigger>[0]> = [
      { projectId: 1, ref: "" },
      { projectId: 1, ref: "a\u0007b" },
      { projectId: 1, ref: "main", variables: { "": "x" } },
      { projectId: 1, ref: "main", variables: { K: 5 as unknown as string } },
      { projectId: -1, ref: "main" },
      { projectPath: "x/..", ref: "main" },
    ];
    for (const p of bad) {
      expect((await code(pipelineTrigger(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("pipelineGetStatus", () => {
  test("request shape and mapping", async () => {
    const { sender, calls } = fakeSender({ status: 200, body: json(PIPE) });
    const out = await pipelineGetStatus({ projectId: "12", pipelineId: 77 }, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("GET");
    expect(r.url).toBe("/api/v4/projects/12/pipelines/77");
    expect(r.body).toBeUndefined();
    expect(r.headers).toEqual({ Accept: "application/json" });
    expect(out.status).toBe("running");
    expect(out.pipelineId).toBe(77);
  });

  test("rejects non-integer pipeline ids", async () => {
    const { sender, calls } = fakeSender({ body: json(PIPE) });
    for (const id of [0, -1, 1.2, "7/8", "", "NaN"] as const) {
      expect((await code(pipelineGetStatus({ projectId: 1, pipelineId: id }, sender))).code).toBe(
        "GITLAB_VALIDATION_ERROR",
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe("error mapping", () => {
  const run = (res: Partial<SenderResponse>) =>
    pipelineGetStatus({ projectId: 1, pipelineId: 2 }, fakeSender(res).sender);

  test("401 and 403 -> auth failed", async () => {
    for (const status of [401, 403]) {
      const e = await code(run({ status, body: "{}" }));
      expect(e.code).toBe("GITLAB_AUTH_FAILED");
      expect(e.details?.["status"]).toBe(status);
    }
  });

  test("404 -> not found", async () => {
    const e = await code(run({ status: 404 }));
    expect(e.code).toBe("GITLAB_NOT_FOUND");
  });

  test("429 -> rate limited with retry-after (case-insensitive header)", async () => {
    const e = await code(run({ status: 429, headers: { "retry-after": "30" } }));
    expect(e.code).toBe("GITLAB_RATE_LIMITED");
    expect(e.details?.["retryAfter"]).toBe("30");
    const e2 = await code(run({ status: 429, headers: { "Retry-After": "12" } }));
    expect(e2.details?.["retryAfter"]).toBe("12");
  });

  test("403 with RateLimit-Remaining 0 -> rate limited", async () => {
    const e = await code(run({ status: 403, headers: { "RateLimit-Remaining": "0" } }));
    expect(e.code).toBe("GITLAB_RATE_LIMITED");
  });

  test("500 -> api error with status and truncated body", async () => {
    const e = await code(run({ status: 500, body: "x".repeat(5000) }));
    expect(e.code).toBe("GITLAB_API_ERROR");
    expect(e.details?.["status"]).toBe(500);
    expect(String(e.details?.["body"]).length).toBeLessThan(600);
  });

  test("non-JSON 2xx -> api error", async () => {
    const e = await code(run({ status: 200, body: "<html>" }));
    expect(e.code).toBe("GITLAB_API_ERROR");
  });
});

describe("refusingSender (production default)", () => {
  test("rejects with GITLAB_CREDENTIAL_BROKER_UNAVAILABLE and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const direct = await code(refusingSender.send(GITLAB_API_ROLE, { method: "GET", url: "/api/v4/x" }));
      expect(direct.code).toBe("GITLAB_CREDENTIAL_BROKER_UNAVAILABLE");
      expect(direct.message).toContain("authenticated-send");

      const viaOps = [
        mergeRequestComment({ projectId: 1, mergeRequestIid: 1, body: "x" }, refusingSender),
        pipelineTrigger({ projectId: 1, ref: "main" }, refusingSender),
        pipelineGetStatus({ projectId: 1, pipelineId: 1 }, refusingSender),
      ];
      for (const p of viaOps) {
        expect((await code(p)).code).toBe("GITLAB_CREDENTIAL_BROKER_UNAVAILABLE");
      }
      // Default argument is the refusing sender too.
      expect((await code(pipelineGetStatus({ projectId: 1, pipelineId: 1 }))).code).toBe(
        "GITLAB_CREDENTIAL_BROKER_UNAVAILABLE",
      );
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test("main.ts re-exports the seam without changing install-path exports", () => {
    expect(main.refusingSender).toBe(refusingSender);
    expect(main.mergeRequestComment).toBe(mergeRequestComment);
    expect(main.pipelineTrigger).toBe(pipelineTrigger);
    expect(main.pipelineGetStatus).toBe(pipelineGetStatus);
    for (const k of ["installStart", "installComplete", "uninstall", "handleWebhook", "processEvent"]) {
      expect(typeof (main as Record<string, unknown>)[k]).toBe("function");
    }
  });
});

describe("no vendor-token custody in outbound code", () => {
  const srcDir = join(import.meta.dir, "..", "src");
  const installPath = new Set(["main.ts", "oauth.ts", "webhook.ts"]);

  test("outbound.ts does not mention kibo or import the extension client", () => {
    const text = readFileSync(join(srcDir, "outbound.ts"), "utf8");
    expect(/kibo/i.test(text)).toBe(false);
    expect(text).not.toContain("@k9o/extension-runtime");
    expect(/\bfetch\s*\(/.test(text)).toBe(false);
  });

  test("no src file outside the install path references kibo", () => {
    const offenders = readdirSync(srcDir)
      .filter((f) => f.endsWith(".ts") && !installPath.has(f))
      .filter((f) => /kibo/i.test(readFileSync(join(srcDir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Operations ported from root B
// ---------------------------------------------------------------------------

const MR = {
  id: 1,
  iid: 4,
  title: "T",
  state: "opened",
  source_branch: "feat",
  target_branch: "main",
  author: { id: 7, username: "ann", email: "x@y" },
  web_url: "https://gitlab.example/g/p/-/merge_requests/4",
  extra: "dropped",
};
const MR_OUT: GitLabMergeRequest = {
  id: 1,
  iid: 4,
  title: "T",
  state: "opened",
  source_branch: "feat",
  target_branch: "main",
  author: { id: 7, username: "ann" },
  web_url: MR.web_url,
};
const ISSUE: GitLabIssue = { id: 2, iid: 9, title: "I", state: "opened", labels: ["a", "b"], web_url: "https://g/i/9" };
const NO_AUTH = (r: SenderRequest) =>
  expect(Object.keys(r.headers ?? {}).map((h) => h.toLowerCase())).not.toContain("authorization");

describe("getMergeRequest", () => {
  test("GET, encoded path, mapping", async () => {
    const { sender, calls } = fakeSender({ body: json(MR) });
    const out = await getMergeRequest({ projectPath: "g/s/p", mergeRequestIid: "4" }, sender);
    const r = calls[0]!.request;
    expect(calls[0]!.role).toBe(GITLAB_API_ROLE);
    expect(r.method).toBe("GET");
    expect(r.url).toBe("/api/v4/projects/g%2Fs%2Fp/merge_requests/4");
    expect(r.body).toBeUndefined();
    expect(r.headers).toEqual({ Accept: "application/json" });
    NO_AUTH(r);
    expect(out).toEqual(MR_OUT);
  });
  test("rejects bad iid and bad project, no call", async () => {
    const { sender, calls } = fakeSender({ body: json(MR) });
    for (const p of [
      { projectId: 1, mergeRequestIid: 0 },
      { projectId: 1, mergeRequestIid: "4/5" },
      { projectPath: "a/../b", mergeRequestIid: 1 },
      { mergeRequestIid: 1 } as never,
    ]) {
      expect((await code(getMergeRequest(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("404 not found, 401 auth failed, non-object api error", async () => {
    const p = { projectId: 1, mergeRequestIid: 1 };
    expect((await code(getMergeRequest(p, fakeSender({ status: 404 }).sender))).code).toBe("GITLAB_NOT_FOUND");
    expect((await code(getMergeRequest(p, fakeSender({ status: 401 }).sender))).code).toBe("GITLAB_AUTH_FAILED");
    expect((await code(getMergeRequest(p, fakeSender({ body: "[]" }).sender))).code).toBe("GITLAB_API_ERROR");
  });
});

describe("createMergeRequest", () => {
  test("POST body carries only supplied fields", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(MR) });
    const out = await createMergeRequest(
      {
        projectId: 3,
        source_branch: "feat",
        target_branch: "main",
        title: "T",
        description: "line1\nline2",
        assignee_ids: [1, 2],
        reviewer_ids: [3],
        labels: ["x"],
        remove_source_branch: true,
      },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/api/v4/projects/3/merge_requests");
    expect(r.headers).toEqual({ Accept: "application/json", "Content-Type": "application/json" });
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({
      source_branch: "feat",
      target_branch: "main",
      title: "T",
      description: "line1\nline2",
      assignee_ids: [1, 2],
      reviewer_ids: [3],
      labels: ["x"],
      remove_source_branch: true,
    });
    expect(out).toEqual(MR_OUT);
    const min = fakeSender({ status: 201, body: json(MR) });
    await createMergeRequest({ projectId: 3, source_branch: "a", target_branch: "b", title: "t" }, min.sender);
    expect(JSON.parse(min.calls[0]!.request.body!)).toEqual({ source_branch: "a", target_branch: "b", title: "t" });
  });
  test("validation rejections make no call", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(MR) });
    const base = { projectId: 1, source_branch: "a", target_branch: "b", title: "t" };
    const bad = [
      { ...base, source_branch: "" },
      { ...base, target_branch: "b\u0000" },
      { ...base, title: "  " },
      { ...base, assignee_ids: [0] },
      { ...base, reviewer_ids: ["x"] as never },
      { ...base, labels: [""] },
      { ...base, remove_source_branch: "yes" as never },
      { ...base, description: "a\u0007" },
      { source_branch: "a", target_branch: "b", title: "t" } as never,
    ];
    for (const p of bad) {
      expect((await code(createMergeRequest(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("409 -> MR_NOT_MERGEABLE", async () => {
    const e = await code(
      createMergeRequest(
        { projectId: 1, source_branch: "a", target_branch: "b", title: "t" },
        fakeSender({ status: 409, body: "{}" }).sender,
      ),
    );
    expect(e.code).toBe("GITLAB_MR_NOT_MERGEABLE");
    expect(e.details?.["status"]).toBe(409);
  });
});

describe("updateMergeRequest", () => {
  test("PUT with only supplied fields", async () => {
    const { sender, calls } = fakeSender({ body: json(MR) });
    await updateMergeRequest(
      { projectPath: "g/p", mergeRequestIid: 4, title: "N", state_event: "close", labels: ["l"] },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("PUT");
    expect(r.url).toBe("/api/v4/projects/g%2Fp/merge_requests/4");
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({ title: "N", state_event: "close", labels: ["l"] });
  });
  test("rejects empty update, bad state_event, bad iid", async () => {
    const { sender, calls } = fakeSender({ body: json(MR) });
    for (const p of [
      { projectId: 1, mergeRequestIid: 1 },
      { projectId: 1, mergeRequestIid: 1, state_event: "merge" as never },
      { projectId: 1, mergeRequestIid: -1, title: "x" },
      { projectId: 1, mergeRequestIid: 1, assignee_ids: "1" as never },
      { projectId: 1, mergeRequestIid: 1, reviewer_ids: [0] },
      { projectId: 1, mergeRequestIid: 1, labels: [""] },
      { projectId: 1, mergeRequestIid: 1, labels: "x" as never },
      { projectId: 1, mergeRequestIid: 1, title: "t\u0000" },
      { projectId: 1, mergeRequestIid: 1, description: "d\u0007" },
    ]) {
      expect((await code(updateMergeRequest(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("405 -> MR_NOT_MERGEABLE, 429 -> rate limited", async () => {
    const p = { projectId: 1, mergeRequestIid: 1, title: "x" };
    expect((await code(updateMergeRequest(p, fakeSender({ status: 405 }).sender))).code).toBe(
      "GITLAB_MR_NOT_MERGEABLE",
    );
    expect((await code(updateMergeRequest(p, fakeSender({ status: 429 }).sender))).code).toBe(
      "GITLAB_RATE_LIMITED",
    );
  });
});

describe("mergeMergeRequest", () => {
  test("PUT /merge with options body, and {} when none", async () => {
    const a = fakeSender({ body: json({ ...MR, state: "merged" }) });
    const out = await mergeMergeRequest(
      { projectId: 5, mergeRequestIid: 4, merge_commit_message: "m", should_remove_source_branch: true },
      a.sender,
    );
    const r = a.calls[0]!.request;
    expect(r.method).toBe("PUT");
    expect(r.url).toBe("/api/v4/projects/5/merge_requests/4/merge");
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({ merge_commit_message: "m", should_remove_source_branch: true });
    expect(out.state).toBe("merged");
    const b = fakeSender({ body: json(MR) });
    await mergeMergeRequest({ projectId: 5, mergeRequestIid: 4 }, b.sender);
    expect(b.calls[0]!.request.body).toBe("{}");
  });
  test("405/409 -> MR_NOT_MERGEABLE; 404 -> not found; validation", async () => {
    const p = { projectId: 1, mergeRequestIid: 1 };
    for (const status of [405, 409]) {
      expect((await code(mergeMergeRequest(p, fakeSender({ status }).sender))).code).toBe(
        "GITLAB_MR_NOT_MERGEABLE",
      );
    }
    expect((await code(mergeMergeRequest(p, fakeSender({ status: 404 }).sender))).code).toBe("GITLAB_NOT_FOUND");
    const { sender, calls } = fakeSender({ body: json(MR) });
    expect((await code(mergeMergeRequest({ ...p, should_remove_source_branch: 1 as never }, sender))).code).toBe(
      "GITLAB_VALIDATION_ERROR",
    );
    expect((await code(mergeMergeRequest({ ...p, merge_commit_message: "" }, sender))).code).toBe(
      "GITLAB_VALIDATION_ERROR",
    );
    expect(calls).toHaveLength(0);
  });
});

describe("createIssue", () => {
  test("POST body and mapping", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(ISSUE) });
    const out = await createIssue(
      { projectId: 8, title: "I", description: "d", labels: ["a"], assignee_ids: [1], milestone_id: 3, due_date: "2026-12-31" },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/api/v4/projects/8/issues");
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({
      title: "I",
      description: "d",
      labels: ["a"],
      assignee_ids: [1],
      milestone_id: 3,
      due_date: "2026-12-31",
    });
    expect(out).toEqual(ISSUE);
  });
  test("validation rejections", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(ISSUE) });
    for (const p of [
      { projectId: 1, title: "" },
      { projectId: 1, title: "t", due_date: "12/31/2026" },
      { projectId: 1, title: "t", milestone_id: 0 },
      { projectId: 1, title: "t", labels: [3 as never] },
      { projectId: 1, title: "t", assignee_ids: [1.5] },
    ]) {
      expect((await code(createIssue(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("403 -> auth failed, 500 -> api error", async () => {
    const p = { projectId: 1, title: "t" };
    expect((await code(createIssue(p, fakeSender({ status: 403 }).sender))).code).toBe("GITLAB_AUTH_FAILED");
    expect((await code(createIssue(p, fakeSender({ status: 500 }).sender))).code).toBe("GITLAB_API_ERROR");
  });
});

describe("updateIssue", () => {
  test("PUT by issueIid", async () => {
    const { sender, calls } = fakeSender({ body: json(ISSUE) });
    const out = await updateIssue(
      { projectPath: "g/p", issueIid: "9", state_event: "reopen", due_date: "2026-01-02" },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("PUT");
    expect(r.url).toBe("/api/v4/projects/g%2Fp/issues/9");
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({ state_event: "reopen", due_date: "2026-01-02" });
    expect(out.iid).toBe(9);
  });
  test("rejects empty update, bad iid, bad state_event", async () => {
    const { sender, calls } = fakeSender({ body: json(ISSUE) });
    for (const p of [
      { projectId: 1, issueIid: 1 },
      { projectId: 1, issueIid: 0, title: "x" },
      { projectId: 1, issueIid: 1, state_event: "open" as never },
    ]) {
      expect((await code(updateIssue(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("404 -> not found", async () => {
    expect(
      (await code(updateIssue({ projectId: 1, issueIid: 1, title: "x" }, fakeSender({ status: 404 }).sender))).code,
    ).toBe("GITLAB_NOT_FOUND");
  });
});

describe("createRelease", () => {
  const REL = { name: "v1", tag_name: "v1.0", description: "d", released_at: "2026-01-01T00:00:00Z" };
  test("POST body with asset links and mapping", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json({ ...REL, extra: 1 }) });
    const out = await createRelease(
      {
        projectId: 2,
        name: "v1",
        tag_name: "v1.0",
        description: "d",
        ref: "main",
        released_at: "2026-01-01T00:00:00Z",
        assets: { links: [{ name: "bin", url: "https://x/y", link_type: "package" }] },
      },
      sender,
    );
    const r = calls[0]!.request;
    expect(r.method).toBe("POST");
    expect(r.url).toBe("/api/v4/projects/2/releases");
    NO_AUTH(r);
    expect(JSON.parse(r.body!)).toEqual({
      name: "v1",
      tag_name: "v1.0",
      description: "d",
      ref: "main",
      released_at: "2026-01-01T00:00:00Z",
      assets: { links: [{ name: "bin", url: "https://x/y", link_type: "package" }] },
    });
    expect(out).toEqual(REL);
  });
  test("validation rejections", async () => {
    const { sender, calls } = fakeSender({ status: 201, body: json(REL) });
    const base = { projectId: 1, name: "n", tag_name: "t", description: "d" };
    for (const p of [
      { ...base, name: "" },
      { ...base, tag_name: " " },
      { ...base, description: 5 as never },
      { ...base, released_at: "yesterday" },
      { ...base, assets: { links: [{ name: "a", url: "javascript:x" }] } },
      { ...base, assets: { links: [{ name: "a", url: "https://x", link_type: "zip" as never }] } },
      { ...base, assets: { links: [{ name: "", url: "https://x" }] } },
    ]) {
      expect((await code(createRelease(p, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    }
    expect(calls).toHaveLength(0);
  });
  test("429 -> rate limited", async () => {
    const e = await code(
      createRelease(
        { projectId: 1, name: "n", tag_name: "t", description: "" },
        fakeSender({ status: 429, headers: { "retry-after": "5" } }).sender,
      ),
    );
    expect(e.code).toBe("GITLAB_RATE_LIMITED");
  });
});

describe("getProject", () => {
  test("GET /projects/{id} and mapping", async () => {
    const proj = { id: 12, name: "p", path_with_namespace: "g/p", web_url: "https://g/p", default_branch: "main", secret: 1 };
    const { sender, calls } = fakeSender({ body: json(proj) });
    const out = await getProject({ projectPath: "g/p" }, sender);
    const r = calls[0]!.request;
    expect(r.method).toBe("GET");
    expect(r.url).toBe("/api/v4/projects/g%2Fp");
    NO_AUTH(r);
    expect(out).toEqual({
      id: 12,
      name: "p",
      path_with_namespace: "g/p",
      web_url: "https://g/p",
      default_branch: "main",
    });
  });
  test("both or neither project ref rejected; 404 mapped; non-JSON api error", async () => {
    const { sender, calls } = fakeSender({ body: "{}" });
    expect((await code(getProject({ projectId: 1, projectPath: "a/b" } as never, sender))).code).toBe(
      "GITLAB_VALIDATION_ERROR",
    );
    expect((await code(getProject({} as never, sender))).code).toBe("GITLAB_VALIDATION_ERROR");
    expect(calls).toHaveLength(0);
    expect((await code(getProject({ projectId: 1 }, fakeSender({ status: 404 }).sender))).code).toBe(
      "GITLAB_NOT_FOUND",
    );
    expect((await code(getProject({ projectId: 1 }, fakeSender({ body: "<x>" }).sender))).code).toBe(
      "GITLAB_API_ERROR",
    );
  });
});

describe("ported operations: refusing default", () => {
  test("every ported operation rejects with the broker error and makes no fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      return new Response("{}");
    }) as unknown as typeof fetch;
    try {
      const P = { projectId: 1 };
      const calls = [
        getMergeRequest({ ...P, mergeRequestIid: 1 }),
        createMergeRequest({ ...P, source_branch: "a", target_branch: "b", title: "t" }),
        updateMergeRequest({ ...P, mergeRequestIid: 1, title: "t" }),
        mergeMergeRequest({ ...P, mergeRequestIid: 1 }),
        createIssue({ ...P, title: "t" }),
        updateIssue({ ...P, issueIid: 1, title: "t" }),
        createRelease({ ...P, name: "n", tag_name: "t", description: "" }),
        getProject(P),
      ];
      for (const c of calls) {
        expect((await code(c)).code).toBe("GITLAB_CREDENTIAL_BROKER_UNAVAILABLE");
      }
      expect(fetchCalls).toBe(0);
      expect(main.getProject).toBe(getProject);
      expect(main.mergeMergeRequest).toBe(mergeMergeRequest);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
