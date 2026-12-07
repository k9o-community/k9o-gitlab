/**
 * k9o-gitlab — webhook receiver.
 *
 * GitLab signs webhooks with an operator-configured secret token in the
 * `X-Gitlab-Token` header (constant-time string match — not HMAC). Verification
 * is mandatory; mismatched tokens are rejected before payload parsing.
 *
 * Event types are surfaced via `X-Gitlab-Event` header:
 *   "Push Hook" | "Merge Request Hook" | "Pipeline Hook" | "Deployment Hook"
 */

export type GitlabEventType =
  | "push"
  | "merge_request"
  | "pipeline"
  | "deployment"
  | "tag_push"
  | "issue"
  | "note"
  | "unknown";

export type NormalisedEvent = {
  eventType: GitlabEventType;
  gitlabProject: string;
  eventId: string;
  payload: Record<string, unknown>;
  receivedAtMs: number;
};

const HEADER_TO_TYPE: Record<string, GitlabEventType> = {
  "Push Hook": "push",
  "Tag Push Hook": "tag_push",
  "Merge Request Hook": "merge_request",
  "Pipeline Hook": "pipeline",
  "Deployment Hook": "deployment",
  "Issue Hook": "issue",
  "Note Hook": "note",
};

/**
 * normaliseWebhook — convert a verified webhook payload into a NormalisedEvent.
 *
 * The platform gateway has already verified the X-Gitlab-Token (scheme `gitlab-token`; the extension never holds the
 * secret), so this takes the parsed JSON body and the X-Gitlab-Event header value. Returns a row ready for insert into
 * gitlab_events.
 */
export function normaliseWebhook(
  eventHeader: string | undefined,
  eventIdHeader: string | undefined,
  payload: Record<string, unknown>,
): NormalisedEvent {
  const eventType = HEADER_TO_TYPE[eventHeader ?? ""] ?? "unknown";

  // gitlab_project = project.path_with_namespace (preferred) or project.web_url-derived
  const project = payload["project"] as Record<string, unknown> | undefined;
  const gitlabProject = String(project?.["path_with_namespace"] ?? project?.["full_path"] ?? "");

  // event_id from header (X-Gitlab-Event-UUID) preferred; fallback to payload-derived stable hash
  const eventId =
    eventIdHeader ??
    String(
      (payload["object_attributes"] as Record<string, unknown> | undefined)?.["id"] ??
        payload["after"] ??
        Date.now(),
    );

  return {
    eventType,
    gitlabProject,
    eventId,
    payload,
    receivedAtMs: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Entity extractors — pull row shapes for materialised view inserts
// ---------------------------------------------------------------------------

export type MrRow = {
  gitlabProject: string;
  iid: number;
  globalId: number;
  title: string;
  state: string;
  authorUsername: string;
  sourceBranch: string;
  targetBranch: string;
  webUrl: string;
  lastEventAt: string;
  createdAtGitlab: string;
  updatedAtGitlab: string;
};

export function extractMrRow(event: NormalisedEvent): MrRow | null {
  if (event.eventType !== "merge_request") return null;
  const attrs = event.payload["object_attributes"] as Record<string, unknown> | undefined;
  const user = event.payload["user"] as Record<string, unknown> | undefined;
  if (!attrs) return null;
  return {
    gitlabProject: event.gitlabProject,
    iid: Number(attrs["iid"] ?? 0),
    globalId: Number(attrs["id"] ?? 0),
    title: String(attrs["title"] ?? ""),
    state: String(attrs["state"] ?? "opened"),
    authorUsername: String(user?.["username"] ?? ""),
    sourceBranch: String(attrs["source_branch"] ?? ""),
    targetBranch: String(attrs["target_branch"] ?? ""),
    webUrl: String(attrs["url"] ?? ""),
    lastEventAt: String(attrs["updated_at"] ?? new Date().toISOString()),
    createdAtGitlab: String(attrs["created_at"] ?? new Date().toISOString()),
    updatedAtGitlab: String(attrs["updated_at"] ?? new Date().toISOString()),
  };
}

export type PipelineRow = {
  gitlabProject: string;
  pipelineId: number;
  status: string;
  ref: string;
  sha: string;
  source: string;
  durationSeconds: number | null;
  webUrl: string;
  lastEventAt: string;
  createdAtGitlab: string;
};

export function extractPipelineRow(event: NormalisedEvent): PipelineRow | null {
  if (event.eventType !== "pipeline") return null;
  const attrs = event.payload["object_attributes"] as Record<string, unknown> | undefined;
  const project = event.payload["project"] as Record<string, unknown> | undefined;
  if (!attrs) return null;
  return {
    gitlabProject: event.gitlabProject,
    pipelineId: Number(attrs["id"] ?? 0),
    status: String(attrs["status"] ?? "running"),
    ref: String(attrs["ref"] ?? ""),
    sha: String(attrs["sha"] ?? ""),
    source: String(attrs["source"] ?? ""),
    durationSeconds: attrs["duration"] !== null ? Number(attrs["duration"] ?? 0) : null,
    webUrl: `${String(project?.["web_url"] ?? "")}/-/pipelines/${String(attrs["id"] ?? "")}`,
    lastEventAt: String(attrs["finished_at"] ?? attrs["created_at"] ?? new Date().toISOString()),
    createdAtGitlab: String(attrs["created_at"] ?? new Date().toISOString()),
  };
}
