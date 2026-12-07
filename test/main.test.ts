import { describe, expect, test, beforeEach } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { manifest } from "../manifest.ts";
import {
  installStart,
  installComplete,
  uninstall,
  handleWebhook,
  processEvent,
  normaliseWebhook,
  RETIRED_MESSAGE,
} from "../src/main.ts";
import {
  authorizationUrl,
  type OAuthConfig,
} from "../src/oauth.ts";
import { GitlabErrorCode } from "../src/error.ts";

const TEST_OAUTH_CONFIG: OAuthConfig = {
  baseUrl: "https://gitlab.com",
  clientId: "test-client-id",
  redirectUri: "https://api.k9o.io/v2/projects/proj_test/extensions/k9o-gitlab/oauth/callback",
};

beforeEach(() => { uninstall(); });

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

describe("gitlab manifest", () => {
  test("slug is 'gitlab'", () => {
    expect(manifest.slug).toBe("gitlab");
  });

  test("attribution.trailblazer is omitted: it is platform-assigned (the catalogue signer refuses a manifest that sets it)", () => {
    expect(manifest.attribution?.trailblazer).toBeUndefined();
  });

  test("declares no tables: no schema, no migrations, no personal_data, no tables grant (nothing in src/ writes a table)", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["schema"]).toBeUndefined();
    expect(m["personal_data"]).toBeUndefined();
    expect(manifest.permissions.some((p) => p.domain === "tables")).toBe(false);
    expect(existsSync(join(import.meta.dir, "..", "migrations"))).toBe(false);
  });

  test("🔴 declares no webhooks grant (no webhooks grant in a release that ships no function and declares no verification scheme)", () => {
    expect(manifest.permissions.some((p) => p.domain === "webhooks")).toBe(false);
  });

  test("launch scope: declares no hooks and no webhookIngress", () => {
    const m = manifest as unknown as Record<string, unknown>;
    expect(m["hooks"]).toBeUndefined();
    expect(m["webhookIngress"]).toBeUndefined();
  });

  test("launch scope: no public text claims incoming-webhook processing", () => {
    const text = `${manifest.description} ${manifest.listing.tagline} ${manifest.listing.summary}`;
    expect(text).not.toMatch(/listen for events|on every event|events sync|webhook secret verification/i);
  });

  test("declares no permissions", () => {
    expect(manifest.permissions).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Authorization URL (unit)
// ---------------------------------------------------------------------------

describe("gitlab authorizationUrl", () => {
  test("builds authorize URL with PKCE + scope params", () => {
    const url = authorizationUrl(TEST_OAUTH_CONFIG, "state-xyz", "challenge-abc");
    expect(url).toContain("https://gitlab.com/oauth/authorize?");
    expect(url).toContain("client_id=test-client-id");
    expect(url).toContain("code_challenge=challenge-abc");
    expect(url).toContain("code_challenge_method=S256");
    expect(url).toContain("scope=api+read_user+read_repository");
    expect(url).toContain("state=state-xyz");
  });

  test("carries no client secret", () => {
    const url = authorizationUrl(TEST_OAUTH_CONFIG, "s", "c");
    expect(url).not.toContain("secret");
  });

  test("strips trailing slash from baseUrl", () => {
    const url = authorizationUrl(
      { ...TEST_OAUTH_CONFIG, baseUrl: "https://gitlab.acme.io/" },
      "s",
      "c",
    );
    expect(url.startsWith("https://gitlab.acme.io/oauth/authorize")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// No in-extension webhook secret handling
// ---------------------------------------------------------------------------

describe("gitlab holds no webhook secret", () => {
  test("the module does not export a token comparison (the gateway's gitlab-token verifier is the only one)", async () => {
    const mod = (await import("../src/main.ts")) as Record<string, unknown>;
    expect(mod["verifyWebhookToken"]).toBeUndefined();
    expect(typeof mod["normaliseWebhook"]).toBe("function");
  });
});

// ---------------------------------------------------------------------------
// Webhook normalisation (unit)
// ---------------------------------------------------------------------------

describe("gitlab normaliseWebhook", () => {
  test("classifies Merge Request Hook payload", () => {
    const ev = normaliseWebhook("Merge Request Hook", "uuid-mr-001", {
      project: { path_with_namespace: "acme/api" },
      object_attributes: { id: 12345, iid: 42, title: "Add foo", state: "opened" },
      user: { username: "alice" },
    });
    expect(ev.eventType).toBe("merge_request");
    expect(ev.gitlabProject).toBe("acme/api");
    expect(ev.eventId).toBe("uuid-mr-001");
  });

  test("classifies Pipeline Hook payload", () => {
    const ev = normaliseWebhook("Pipeline Hook", "uuid-pl-001", {
      project: { path_with_namespace: "acme/api", web_url: "https://gitlab.com/acme/api" },
      object_attributes: { id: 9999, status: "success", ref: "main", sha: "abc123" },
    });
    expect(ev.eventType).toBe("pipeline");
  });

  test("falls back to 'unknown' for unrecognised X-Gitlab-Event header", () => {
    const ev = normaliseWebhook("Something Weird", "uuid", { project: {} });
    expect(ev.eventType).toBe("unknown");
  });
});

// ---------------------------------------------------------------------------
// Retirement pins
// ---------------------------------------------------------------------------

describe("gitlab retired credential handling", () => {
  async function codeOf(p: Promise<unknown>): Promise<{ code?: string | undefined; message?: string | undefined }> {
    try {
      await p;
    } catch (e) {
      const err = e as { code?: string | undefined; message?: string | undefined };
      return { code: err.code, message: err.message };
    }
    return {};
  }

  test("installStart rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(installStart({ config: {}, state: "s", codeChallenge: "c" }));
    expect(r.code).toBe(GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("installComplete rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(installComplete({ code: "x", state: "s", codeVerifier: "v" }));
    expect(r.code).toBe(GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("handleWebhook rejects with the credential-broker-unavailable code", async () => {
    const r = await codeOf(handleWebhook({ headers: { "x-gitlab-token": "x" }, body: {} }));
    expect(r.code).toBe(GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE);
    expect(r.message).toBe(RETIRED_MESSAGE);
  });

  test("code constant is GITLAB_CREDENTIAL_BROKER_UNAVAILABLE", () => {
    expect(GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE).toBe("GITLAB_CREDENTIAL_BROKER_UNAVAILABLE");
  });

  test("uninstall is a no-op that returns undefined", () => {
    expect(uninstall()).toBeUndefined();
  });

  test("no file in src/ mentions the retired credential vocabulary", () => {
    const dir = join(import.meta.dir, "..", "src");
    const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(join(dir, f), "utf8");
      for (const word of ["kibo", "client_secret", "refresh_token"]) {
        expect(`${f}:${text.includes(word)}`).toBe(`${f}:false`);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Entity extraction
// ---------------------------------------------------------------------------

describe("gitlab processEvent", () => {
  test("extracts MR row from merge_request event", () => {
    const event = normaliseWebhook("Merge Request Hook", "uuid-mr", {
      project: { path_with_namespace: "acme/api" },
      object_attributes: {
        id: 12345,
        iid: 42,
        title: "Add the thing",
        state: "opened",
        source_branch: "feat/the-thing",
        target_branch: "main",
        url: "https://gitlab.com/acme/api/-/merge_requests/42",
        created_at: "2026-05-15T10:00:00Z",
        updated_at: "2026-05-15T11:00:00Z",
      },
      user: { username: "alice" },
    });
    const { mrRow, pipelineRow } = processEvent(event);
    expect(mrRow).not.toBeNull();
    expect(mrRow?.iid).toBe(42);
    expect(mrRow?.state).toBe("opened");
    expect(mrRow?.authorUsername).toBe("alice");
    expect(pipelineRow).toBeNull();
  });

  test("extracts Pipeline row from pipeline event", () => {
    const event = normaliseWebhook("Pipeline Hook", "uuid-pl", {
      project: { path_with_namespace: "acme/api", web_url: "https://gitlab.com/acme/api" },
      object_attributes: {
        id: 999,
        status: "success",
        ref: "main",
        sha: "abc123",
        source: "push",
        duration: 142,
        created_at: "2026-05-15T10:00:00Z",
        finished_at: "2026-05-15T10:02:22Z",
      },
    });
    const { mrRow, pipelineRow } = processEvent(event);
    expect(pipelineRow).not.toBeNull();
    expect(pipelineRow?.pipelineId).toBe(999);
    expect(pipelineRow?.status).toBe("success");
    expect(pipelineRow?.webUrl).toContain("/-/pipelines/999");
    expect(mrRow).toBeNull();
  });

  test("returns null entity rows for unrelated event types", () => {
    const event = normaliseWebhook("Push Hook", "uuid-push", { project: { path_with_namespace: "x/y" } });
    const { mrRow, pipelineRow } = processEvent(event);
    expect(mrRow).toBeNull();
    expect(pipelineRow).toBeNull();
  });
});
