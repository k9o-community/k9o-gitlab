/**
 * k9o-gitlab — outbound GitLab REST operations behind the credential seam.
 *
 * No code in this file reads, stores, decrypts or forwards a vendor
 * credential. Every request is handed to an injected `AuthenticatedSender`
 * which mirrors the platform oracle verb `authenticated_send(role, request)`:
 * the extension builds the canonical request (method, path, headers, body);
 * the platform attaches the credential inside its own boundary, sends the
 * request to the destination the install's descriptor binds (never one the
 * extension names), and returns only the downstream response.
 *
 * That verb is not extension-callable yet, so the production default
 * (`refusingSender`) refuses every call with
 * GITLAB_CREDENTIAL_BROKER_UNAVAILABLE. It performs no network I/O.
 *
 * Operations (openapi operationIds): merge_request_comment, pipeline_trigger,
 * pipeline_get_status.
 *
 * Ported from root B (src/gitlab.ts), not yet in openapi.yaml: getMergeRequest,
 * createMergeRequest, updateMergeRequest, mergeMergeRequest, createIssue,
 * updateIssue, createRelease, getProject. Root B's getPipeline is the same job
 * as pipelineGetStatus and its triggerPipeline (/trigger/pipeline) overlaps
 * pipelineTrigger (/pipeline): this file keeps its own two.
 */

import { ExtensionError, GitlabErrorCode } from "./error.ts";

// ---------------------------------------------------------------------------
// Seam
// ---------------------------------------------------------------------------

/** Credential role name the install descriptor binds for GitLab API calls. */
export const GITLAB_API_ROLE = "gitlab_api";

export type SenderRequest = {
  method: string;
  /**
   * Path-relative request target (e.g. `/api/v4/projects/1/pipeline`). The
   * destination host is bound by the install; a sender must ignore any host.
   */
  url: string;
  headers?: Record<string, string>;
  body?: string;
};

export type SenderResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

/** Mirrors the oracle verb `authenticated_send(role, request)`. */
export interface AuthenticatedSender {
  send(role: string, request: SenderRequest): Promise<SenderResponse>;
}

/** Production default: refuses until the platform verb exists. */
export const refusingSender: AuthenticatedSender = {
  async send(): Promise<SenderResponse> {
    throw new ExtensionError(
      GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE,
      "GitLab calls require the platform's authenticated-send verb, which is not available yet. " +
        "No request was made.",
    );
  },
};

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** GitLab note body limit. */
export const MAX_COMMENT_LENGTH = 1_000_000;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function invalid(message: string): ExtensionError {
  return new ExtensionError(GitlabErrorCode.VALIDATION_ERROR, message);
}

function positiveInt(value: unknown, name: string): number {
  let n: number;
  if (typeof value === "number") n = value;
  else if (typeof value === "string" && /^[0-9]+$/.test(value)) n = Number(value);
  else throw invalid(`${name} must be a positive integer.`);
  if (!Number.isSafeInteger(n) || n <= 0) throw invalid(`${name} must be a positive integer.`);
  return n;
}

function projectPathSegment(path: unknown): string {
  if (typeof path !== "string" || path.length === 0 || path.trim().length === 0) {
    throw invalid("projectPath must be a non-empty string.");
  }
  if (CONTROL_CHARS.test(path)) throw invalid("projectPath contains control characters.");
  if (path.includes("..")) throw invalid("projectPath must not contain '..'.");
  if (path.includes("%") || path.includes("\\")) {
    throw invalid("projectPath contains an illegal character.");
  }
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === ".")) {
    throw invalid("projectPath must be of the form group[/subgroup]/project.");
  }
  // One path segment: the slashes inside the namespace path are encoded.
  return encodeURIComponent(path);
}

export type ProjectRef =
  | { projectId: number | string; projectPath?: undefined }
  | { projectPath: string; projectId?: undefined };

function projectSegment(ref: ProjectRef): string {
  const hasId = ref.projectId !== undefined;
  const hasPath = ref.projectPath !== undefined;
  if (hasId === hasPath) throw invalid("Exactly one of projectId or projectPath is required.");
  return hasId ? String(positiveInt(ref.projectId, "projectId")) : projectPathSegment(ref.projectPath);
}

// ---------------------------------------------------------------------------
// Request helper with centralised error mapping
// ---------------------------------------------------------------------------

const MAX_ERROR_BODY = 500;

function header(headers: Record<string, string>, name: string): string | undefined {
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (k.toLowerCase() === want) return v;
  }
  return undefined;
}

function truncate(text: string): string {
  return text.length > MAX_ERROR_BODY ? `${text.slice(0, MAX_ERROR_BODY)}...` : text;
}

async function callGitlab(
  sender: AuthenticatedSender,
  method: "GET" | "POST" | "PUT",
  path: string,
  body?: unknown,
  opts: { mergeConflictCode?: boolean } = {},
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const request: SenderRequest = { method, url: path, headers };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    request.body = JSON.stringify(body);
  }

  const res = await sender.send(GITLAB_API_ROLE, request);
  const status = res.status;

  const retryAfter = header(res.headers, "retry-after");
  const remaining = header(res.headers, "ratelimit-remaining");
  if (status === 429 || (status === 403 && remaining === "0")) {
    throw new ExtensionError(
      GitlabErrorCode.RATE_LIMITED,
      `GitLab rate limit reached; retry after ${retryAfter ?? "unknown"}`,
      { status, retryAfter: retryAfter ?? null, path },
    );
  }
  if (status === 401 || status === 403) {
    throw new ExtensionError(GitlabErrorCode.AUTH_FAILED, `GitLab rejected the request (${status}).`, {
      status,
      path,
    });
  }
  if (status === 404) {
    throw new ExtensionError(GitlabErrorCode.NOT_FOUND, `GitLab resource not found at ${path}.`, {
      status,
      path,
    });
  }
  if (opts.mergeConflictCode && (status === 405 || status === 409)) {
    throw new ExtensionError(
      GitlabErrorCode.MR_NOT_MERGEABLE,
      `GitLab merge request cannot be completed (${status}) at ${method} ${path}.`,
      { status, path, body: truncate(res.body ?? "") },
    );
  }
  if (status < 200 || status >= 300) {
    throw new ExtensionError(
      GitlabErrorCode.API_ERROR,
      `GitLab API error ${status} at ${method} ${path}`,
      { status, path, body: truncate(res.body ?? "") },
    );
  }

  if (status === 204 || !res.body) return undefined;
  try {
    return JSON.parse(res.body);
  } catch {
    throw new ExtensionError(
      GitlabErrorCode.API_ERROR,
      `GitLab returned a non-JSON response at ${method} ${path}`,
      { status, path, body: truncate(res.body) },
    );
  }
}

function requireObject(raw: unknown, what: string): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ExtensionError(GitlabErrorCode.API_ERROR, `GitLab returned no ${what}.`);
  }
  return raw as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// merge_request_comment
// ---------------------------------------------------------------------------

export type MergeRequestCommentParams = ProjectRef & {
  mergeRequestIid: number | string;
  body: string;
};

export type MergeRequestCommentResult = {
  noteId: number;
  body: string;
  createdAt: string | null;
};

export async function mergeRequestComment(
  params: MergeRequestCommentParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<MergeRequestCommentResult> {
  const project = projectSegment(params);
  const iid = positiveInt(params.mergeRequestIid, "mergeRequestIid");
  if (typeof params.body !== "string" || params.body.trim().length === 0) {
    throw invalid("Comment body must be a non-empty string.");
  }
  if (params.body.length > MAX_COMMENT_LENGTH) {
    throw invalid(`Comment body exceeds ${MAX_COMMENT_LENGTH} characters.`);
  }

  const raw = requireObject(
    await callGitlab(sender, "POST", `/api/v4/projects/${project}/merge_requests/${iid}/notes`, {
      body: params.body,
    }),
    "note",
  );
  return {
    noteId: Number(raw["id"]),
    body: String(raw["body"] ?? ""),
    createdAt: raw["created_at"] != null ? String(raw["created_at"]) : null,
  };
}

// ---------------------------------------------------------------------------
// pipeline_trigger / pipeline_get_status
// ---------------------------------------------------------------------------

export type PipelineSummary = {
  pipelineId: number;
  projectId: number | null;
  status: string;
  ref: string;
  sha: string;
  webUrl: string;
  createdAt: string | null;
  updatedAt: string | null;
};

function mapPipeline(raw: Record<string, unknown>): PipelineSummary {
  return {
    pipelineId: Number(raw["id"]),
    projectId: raw["project_id"] != null ? Number(raw["project_id"]) : null,
    status: String(raw["status"] ?? ""),
    ref: String(raw["ref"] ?? ""),
    sha: String(raw["sha"] ?? ""),
    webUrl: String(raw["web_url"] ?? ""),
    createdAt: raw["created_at"] != null ? String(raw["created_at"]) : null,
    updatedAt: raw["updated_at"] != null ? String(raw["updated_at"]) : null,
  };
}

export type PipelineTriggerParams = ProjectRef & {
  ref: string;
  variables?: Record<string, string>;
};

export async function pipelineTrigger(
  params: PipelineTriggerParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<PipelineSummary> {
  const project = projectSegment(params);
  if (typeof params.ref !== "string" || params.ref.trim().length === 0) {
    throw invalid("ref must be a non-empty string.");
  }
  if (CONTROL_CHARS.test(params.ref)) throw invalid("ref contains control characters.");

  const variables: Array<{ key: string; value: string; variable_type: "env_var" }> = [];
  for (const [key, value] of Object.entries(params.variables ?? {})) {
    if (key.trim().length === 0) throw invalid("Variable keys must be non-empty.");
    if (CONTROL_CHARS.test(key)) throw invalid("Variable key contains control characters.");
    if (typeof value !== "string") throw invalid(`Variable '${key}' must have a string value.`);
    variables.push({ key, value, variable_type: "env_var" });
  }

  const wire: Record<string, unknown> = { ref: params.ref };
  if (variables.length > 0) wire["variables"] = variables;

  const raw = requireObject(
    await callGitlab(sender, "POST", `/api/v4/projects/${project}/pipeline`, wire),
    "pipeline",
  );
  return mapPipeline(raw);
}

export type PipelineGetStatusParams = ProjectRef & {
  pipelineId: number | string;
};

export async function pipelineGetStatus(
  params: PipelineGetStatusParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<PipelineSummary> {
  const project = projectSegment(params);
  const pipelineId = positiveInt(params.pipelineId, "pipelineId");
  const raw = requireObject(
    await callGitlab(sender, "GET", `/api/v4/projects/${project}/pipelines/${pipelineId}`),
    "pipeline",
  );
  return mapPipeline(raw);
}

// ---------------------------------------------------------------------------
// Ported from root B: merge requests, issues, releases, project
// ---------------------------------------------------------------------------

export type GitLabMergeRequest = {
  id: number;
  iid: number;
  title: string;
  state: "opened" | "closed" | "locked" | "merged";
  source_branch: string;
  target_branch: string;
  author: { id: number; username: string } | null;
  web_url: string;
};

export type GitLabIssue = {
  id: number;
  iid: number;
  title: string;
  state: "opened" | "closed";
  labels: readonly string[];
  web_url: string;
};

export type GitLabRelease = {
  name: string;
  tag_name: string;
  description: string;
  released_at: string;
};

export type GitLabProject = {
  id: number;
  name: string;
  path_with_namespace: string;
  web_url: string;
  default_branch: string;
};

function str(raw: Record<string, unknown>, key: string): string {
  return String(raw[key] ?? "");
}

function mapMergeRequest(raw: Record<string, unknown>): GitLabMergeRequest {
  const a = raw["author"];
  const author =
    a !== null && typeof a === "object" && !Array.isArray(a)
      ? {
          id: Number((a as Record<string, unknown>)["id"]),
          username: String((a as Record<string, unknown>)["username"] ?? ""),
        }
      : null;
  return {
    id: Number(raw["id"]),
    iid: Number(raw["iid"]),
    title: str(raw, "title"),
    state: str(raw, "state") as GitLabMergeRequest["state"],
    source_branch: str(raw, "source_branch"),
    target_branch: str(raw, "target_branch"),
    author,
    web_url: str(raw, "web_url"),
  };
}

function mapIssue(raw: Record<string, unknown>): GitLabIssue {
  const labels = Array.isArray(raw["labels"]) ? raw["labels"].map((l) => String(l)) : [];
  return {
    id: Number(raw["id"]),
    iid: Number(raw["iid"]),
    title: str(raw, "title"),
    state: str(raw, "state") as GitLabIssue["state"],
    labels,
    web_url: str(raw, "web_url"),
  };
}

function mapRelease(raw: Record<string, unknown>): GitLabRelease {
  return {
    name: str(raw, "name"),
    tag_name: str(raw, "tag_name"),
    description: str(raw, "description"),
    released_at: str(raw, "released_at"),
  };
}

function mapProject(raw: Record<string, unknown>): GitLabProject {
  return {
    id: Number(raw["id"]),
    name: str(raw, "name"),
    path_with_namespace: str(raw, "path_with_namespace"),
    web_url: str(raw, "web_url"),
    default_branch: str(raw, "default_branch"),
  };
}

function plainString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalid(`${name} must be a non-empty string.`);
  }
  if (CONTROL_CHARS.test(value)) throw invalid(`${name} contains control characters.`);
  return value;
}

/** Free text: newlines and tabs allowed, other control characters rejected. */
function textString(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && value.trim().length === 0)) {
    throw invalid(`${name} must be a non-empty string.`);
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw invalid(`${name} contains control characters.`);
  }
  return value;
}

function intList(value: unknown, name: string): number[] {
  if (!Array.isArray(value)) throw invalid(`${name} must be an array of positive integers.`);
  return value.map((v) => positiveInt(v, name));
}

function stringList(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw invalid(`${name} must be an array of strings.`);
  return value.map((v) => plainString(v, name));
}

function boolValue(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") throw invalid(`${name} must be a boolean.`);
  return value;
}

function stateEvent(value: unknown): "close" | "reopen" {
  if (value !== "close" && value !== "reopen") throw invalid("state_event must be 'close' or 'reopen'.");
  return value;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function dueDate(value: unknown): string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) throw invalid("due_date must be YYYY-MM-DD.");
  return value;
}

// ---- getMergeRequest ------------------------------------------------------

export type GetMergeRequestParams = ProjectRef & { mergeRequestIid: number | string };

export async function getMergeRequest(
  params: GetMergeRequestParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabMergeRequest> {
  const project = projectSegment(params);
  const iid = positiveInt(params.mergeRequestIid, "mergeRequestIid");
  const raw = requireObject(
    await callGitlab(sender, "GET", `/api/v4/projects/${project}/merge_requests/${iid}`),
    "merge request",
  );
  return mapMergeRequest(raw);
}

// ---- createMergeRequest ---------------------------------------------------

export type CreateMergeRequestParams = ProjectRef & {
  source_branch: string;
  target_branch: string;
  title: string;
  description?: string;
  assignee_ids?: readonly number[];
  reviewer_ids?: readonly number[];
  labels?: readonly string[];
  remove_source_branch?: boolean;
};

export async function createMergeRequest(
  params: CreateMergeRequestParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabMergeRequest> {
  const project = projectSegment(params);
  const wire: Record<string, unknown> = {
    source_branch: plainString(params.source_branch, "source_branch"),
    target_branch: plainString(params.target_branch, "target_branch"),
    title: plainString(params.title, "title"),
  };
  if (params.description !== undefined) wire["description"] = textString(params.description, "description", true);
  if (params.assignee_ids !== undefined) wire["assignee_ids"] = intList(params.assignee_ids, "assignee_ids");
  if (params.reviewer_ids !== undefined) wire["reviewer_ids"] = intList(params.reviewer_ids, "reviewer_ids");
  if (params.labels !== undefined) wire["labels"] = stringList(params.labels, "labels");
  if (params.remove_source_branch !== undefined) {
    wire["remove_source_branch"] = boolValue(params.remove_source_branch, "remove_source_branch");
  }
  const raw = requireObject(
    await callGitlab(sender, "POST", `/api/v4/projects/${project}/merge_requests`, wire, {
      mergeConflictCode: true,
    }),
    "merge request",
  );
  return mapMergeRequest(raw);
}

// ---- updateMergeRequest ---------------------------------------------------

export type UpdateMergeRequestParams = ProjectRef & {
  mergeRequestIid: number | string;
  title?: string;
  description?: string;
  state_event?: "close" | "reopen";
  assignee_ids?: readonly number[];
  reviewer_ids?: readonly number[];
  labels?: readonly string[];
};

export async function updateMergeRequest(
  params: UpdateMergeRequestParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabMergeRequest> {
  const project = projectSegment(params);
  const iid = positiveInt(params.mergeRequestIid, "mergeRequestIid");
  const wire: Record<string, unknown> = {};
  if (params.title !== undefined) wire["title"] = plainString(params.title, "title");
  if (params.description !== undefined) wire["description"] = textString(params.description, "description", true);
  if (params.state_event !== undefined) wire["state_event"] = stateEvent(params.state_event);
  if (params.assignee_ids !== undefined) wire["assignee_ids"] = intList(params.assignee_ids, "assignee_ids");
  if (params.reviewer_ids !== undefined) wire["reviewer_ids"] = intList(params.reviewer_ids, "reviewer_ids");
  if (params.labels !== undefined) wire["labels"] = stringList(params.labels, "labels");
  if (Object.keys(wire).length === 0) throw invalid("At least one field to update is required.");
  const raw = requireObject(
    await callGitlab(sender, "PUT", `/api/v4/projects/${project}/merge_requests/${iid}`, wire, {
      mergeConflictCode: true,
    }),
    "merge request",
  );
  return mapMergeRequest(raw);
}

// ---- mergeMergeRequest ----------------------------------------------------

export type MergeMergeRequestParams = ProjectRef & {
  mergeRequestIid: number | string;
  merge_commit_message?: string;
  should_remove_source_branch?: boolean;
};

export async function mergeMergeRequest(
  params: MergeMergeRequestParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabMergeRequest> {
  const project = projectSegment(params);
  const iid = positiveInt(params.mergeRequestIid, "mergeRequestIid");
  const wire: Record<string, unknown> = {};
  if (params.merge_commit_message !== undefined) {
    wire["merge_commit_message"] = textString(params.merge_commit_message, "merge_commit_message");
  }
  if (params.should_remove_source_branch !== undefined) {
    wire["should_remove_source_branch"] = boolValue(
      params.should_remove_source_branch,
      "should_remove_source_branch",
    );
  }
  const raw = requireObject(
    await callGitlab(sender, "PUT", `/api/v4/projects/${project}/merge_requests/${iid}/merge`, wire, {
      mergeConflictCode: true,
    }),
    "merge request",
  );
  return mapMergeRequest(raw);
}

// ---- createIssue ----------------------------------------------------------

export type CreateIssueParams = ProjectRef & {
  title: string;
  description?: string;
  labels?: readonly string[];
  assignee_ids?: readonly number[];
  milestone_id?: number;
  due_date?: string;
};

export async function createIssue(
  params: CreateIssueParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabIssue> {
  const project = projectSegment(params);
  const wire: Record<string, unknown> = { title: plainString(params.title, "title") };
  if (params.description !== undefined) wire["description"] = textString(params.description, "description", true);
  if (params.labels !== undefined) wire["labels"] = stringList(params.labels, "labels");
  if (params.assignee_ids !== undefined) wire["assignee_ids"] = intList(params.assignee_ids, "assignee_ids");
  if (params.milestone_id !== undefined) wire["milestone_id"] = positiveInt(params.milestone_id, "milestone_id");
  if (params.due_date !== undefined) wire["due_date"] = dueDate(params.due_date);
  const raw = requireObject(
    await callGitlab(sender, "POST", `/api/v4/projects/${project}/issues`, wire),
    "issue",
  );
  return mapIssue(raw);
}

// ---- updateIssue ----------------------------------------------------------

export type UpdateIssueParams = ProjectRef & {
  issueIid: number | string;
  title?: string;
  description?: string;
  state_event?: "close" | "reopen";
  labels?: readonly string[];
  assignee_ids?: readonly number[];
  due_date?: string;
};

export async function updateIssue(
  params: UpdateIssueParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabIssue> {
  const project = projectSegment(params);
  const iid = positiveInt(params.issueIid, "issueIid");
  const wire: Record<string, unknown> = {};
  if (params.title !== undefined) wire["title"] = plainString(params.title, "title");
  if (params.description !== undefined) wire["description"] = textString(params.description, "description", true);
  if (params.state_event !== undefined) wire["state_event"] = stateEvent(params.state_event);
  if (params.labels !== undefined) wire["labels"] = stringList(params.labels, "labels");
  if (params.assignee_ids !== undefined) wire["assignee_ids"] = intList(params.assignee_ids, "assignee_ids");
  if (params.due_date !== undefined) wire["due_date"] = dueDate(params.due_date);
  if (Object.keys(wire).length === 0) throw invalid("At least one field to update is required.");
  const raw = requireObject(
    await callGitlab(sender, "PUT", `/api/v4/projects/${project}/issues/${iid}`, wire),
    "issue",
  );
  return mapIssue(raw);
}

// ---- createRelease --------------------------------------------------------

export type ReleaseLinkType = "other" | "runbook" | "image" | "package";

export type CreateReleaseParams = ProjectRef & {
  name: string;
  tag_name: string;
  description: string;
  ref?: string;
  released_at?: string;
  assets?: {
    links?: readonly { name: string; url: string; link_type?: ReleaseLinkType }[];
  };
};

const LINK_TYPES = new Set(["other", "runbook", "image", "package"]);

export async function createRelease(
  params: CreateReleaseParams,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabRelease> {
  const project = projectSegment(params);
  const wire: Record<string, unknown> = {
    name: plainString(params.name, "name"),
    tag_name: plainString(params.tag_name, "tag_name"),
    description: textString(params.description, "description", true),
  };
  if (params.ref !== undefined) wire["ref"] = plainString(params.ref, "ref");
  if (params.released_at !== undefined) {
    const t = plainString(params.released_at, "released_at");
    if (Number.isNaN(Date.parse(t))) throw invalid("released_at must be an ISO 8601 timestamp.");
    wire["released_at"] = t;
  }
  if (params.assets !== undefined) {
    const links = params.assets.links;
    if (links !== undefined) {
      if (!Array.isArray(links)) throw invalid("assets.links must be an array.");
      wire["assets"] = {
        links: links.map((l) => {
          const link: Record<string, unknown> = {
            name: plainString(l?.name, "assets.links.name"),
            url: plainString(l?.url, "assets.links.url"),
          };
          if (!/^https?:\/\//i.test(link["url"] as string)) {
            throw invalid("assets.links.url must be an http(s) URL.");
          }
          if (l.link_type !== undefined) {
            if (!LINK_TYPES.has(l.link_type)) throw invalid("assets.links.link_type is not recognised.");
            link["link_type"] = l.link_type;
          }
          return link;
        }),
      };
    } else {
      wire["assets"] = {};
    }
  }
  const raw = requireObject(
    await callGitlab(sender, "POST", `/api/v4/projects/${project}/releases`, wire),
    "release",
  );
  return mapRelease(raw);
}

// ---- getProject -----------------------------------------------------------

export async function getProject(
  params: ProjectRef,
  sender: AuthenticatedSender = refusingSender,
): Promise<GitLabProject> {
  const project = projectSegment(params);
  const raw = requireObject(await callGitlab(sender, "GET", `/api/v4/projects/${project}`), "project");
  return mapProject(raw);
}
