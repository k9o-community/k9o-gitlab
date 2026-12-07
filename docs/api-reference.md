# GitLab API reference

Every export, declared route and error of GitLab. For orientation, see the [README](README.md).

The extension has no function and no handler for a request. Everything it offers is an export of the package `@k9o-ext/gitlab` (entry point `src/main.ts`), called from your own code. An export reports a failure by throwing an `ExtensionError` with a `code`, a `message` and optional `details`. It sets no HTTP status. Every operation takes an optional last argument, a sender (see [Sender](#sender)); without one the call throws `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE` after the input is validated.

## Contents

1. [Exports](#1-exports)
2. [Operations](#2-operations)
3. [Routes](#3-routes)
4. [Tables](#4-tables)
5. [Schedules](#5-schedules)
6. [Settings](#6-settings)
7. [Events the extension writes](#7-events-the-extension-writes)
8. [Errors](#8-errors)

## 1. Exports

| Export | Kind | What it does |
|---|---|---|
| `normaliseWebhook` | parser | [Parses a webhook delivery into an event.](#normalisewebhook) |
| `processEvent` | parser | [Splits an event into a merge request row and a pipeline row.](#processevent) |
| `authorizationUrl` (from `src/oauth.ts`) | builder | [Builds the authorization URL.](#authorizationurl) |
| `mergeRequestComment`, `pipelineTrigger`, `pipelineGetStatus`, `getMergeRequest`, `createMergeRequest`, `updateMergeRequest`, `mergeMergeRequest`, `createIssue`, `updateIssue`, `createRelease`, `getProject` | operation | [Section 2.](#2-operations) |
| `installStart`, `installComplete`, `handleWebhook` | refusal | Throw `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE` for any arguments. |
| `uninstall` | no-op | Returns without effect. |
| `refusingSender`, `GITLAB_API_ROLE`, `RETIRED_MESSAGE` | sender | The default sender, the role name `gitlab_api`, and the message the refusals carry. |

### Sender

A sender is an object with `send(role, request)` that returns `{ status, headers, body }`. `role` is always `gitlab_api`. `request` is `{ method, url, headers?, body? }`: `method` is `GET`, `POST` or `PUT`; `url` is a path starting `/api/v4/`, with no host; `headers` holds `Accept: application/json` and, with a body, `Content-Type: application/json`; `body` is a JSON string. The sender attaches the credential and the destination. `refusingSender` throws `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE`, makes no network call, and is the default.

### `normaliseWebhook`

Turns a webhook delivery into one event.

| | |
|---|---|
| Called by | your code |
| Needs | nothing; it checks no signature |
| Idempotent | no: `receivedAtMs` is the current time, and `eventId` falls back to the current time |
| Limits | none |

**Input**: `normaliseWebhook(eventHeader, eventIdHeader, payload)`

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `eventHeader` | string | no | | The `X-Gitlab-Event` value. `Push Hook`, `Tag Push Hook`, `Merge Request Hook`, `Pipeline Hook`, `Deployment Hook`, `Issue Hook` and `Note Hook` map to `push`, `tag_push`, `merge_request`, `pipeline`, `deployment`, `issue` and `note`. Anything else, or absent, gives `unknown`. |
| `eventIdHeader` | string | no | | Used as `eventId` when given. |
| `payload` | object | yes | | The parsed body. |

**Output**

| Field | Type | Notes |
|---|---|---|
| `eventType` | string | One of the eight values above. |
| `gitlabProject` | string | `payload.project.path_with_namespace`, else `payload.project.full_path`, else empty. |
| `eventId` | string | `eventIdHeader`, else `payload.object_attributes.id`, else `payload.after`, else the current time in milliseconds. |
| `payload` | object | The input body, unchanged. |
| `receivedAtMs` | integer | Milliseconds since the epoch when the call ran. |

**Errors**: none thrown.

**Example**: `snippets/illustrative/normalise-webhook.ts`

### `processEvent`

Returns the rows an event carries. Stores nothing.

| | |
|---|---|
| Called by | your code |
| Needs | an event from `normaliseWebhook` |
| Idempotent | yes |
| Limits | none |

**Output**: `{ rawRow, mrRow, pipelineRow }`. `rawRow` is the event. `mrRow` is `null` unless `eventType` is `merge_request` and the body has `object_attributes`. `pipelineRow` is `null` unless `eventType` is `pipeline` and the body has `object_attributes`.

| `mrRow` field | Type | Notes |
|---|---|---|
| `gitlabProject`, `title`, `state`, `authorUsername`, `sourceBranch`, `targetBranch`, `webUrl` | string | `state` defaults to `opened`; `authorUsername` is `user.username`; `webUrl` is `object_attributes.url`. |
| `iid`, `globalId` | integer | `object_attributes.iid` and `.id`; `0` when absent. |
| `lastEventAt`, `createdAtGitlab`, `updatedAtGitlab` | string | From `updated_at` and `created_at`; the current time as ISO 8601 when absent. |

| `pipelineRow` field | Type | Notes |
|---|---|---|
| `gitlabProject`, `ref`, `sha`, `source` | string | From `object_attributes`. |
| `pipelineId` | integer | `object_attributes.id`; `0` when absent. |
| `status` | string | Defaults to `running`. |
| `durationSeconds` | integer or null | `null` when `object_attributes.duration` is `null`. |
| `webUrl` | string | `<project.web_url>/-/pipelines/<id>`. |
| `lastEventAt`, `createdAtGitlab` | string | `finished_at` else `created_at`; `created_at`. The current time as ISO 8601 when absent. |

**Errors**: none thrown.

**Example**: `snippets/illustrative/process-event.ts`

### `authorizationUrl`

Builds `<baseUrl>/oauth/authorize?...` and sends nothing.

| | |
|---|---|
| Called by | your code |
| Needs | nothing |
| Idempotent | yes |
| Limits | none |

**Input**: `authorizationUrl(config, state, codeChallenge)`

| Field | Type | Required | Default | Notes |
|---|---|---|---|---|
| `config.baseUrl` | string | yes | | `https://gitlab.com` or a self-hosted address. One trailing `/` is dropped. |
| `config.clientId` | string | yes | | The GitLab application id. |
| `config.redirectUri` | string | yes | | The callback address. |
| `config.scopes` | array of string | no | `api`, `read_user`, `read_repository` | Joined with a space. |
| `state` | string | yes | | Your state value. |
| `codeChallenge` | string | yes | | The S256 challenge of your code verifier. |

**Output**: a string. The query holds `client_id`, `redirect_uri`, `response_type=code`, `state`, `scope`, `code_challenge` and `code_challenge_method=S256`. **Errors**: none thrown.

**Example**: `snippets/illustrative/build-authorization-url.ts`

## 2. Operations

Every operation validates its input first and throws `GITLAB_VALIDATION_ERROR` on a failure, before the sender is called. The extension sets no rate limit and no retry.

All of them take a project reference: give exactly one of `projectId` (a positive integer or a string of digits) or `projectPath` (`group[/subgroup]/project`: not blank, no control characters, no `..`, `%` or `\`, no empty or `.` segment; sent URL-encoded). Both or neither throws `GITLAB_VALIDATION_ERROR`.

A text value called "non-blank" is a string with a non-whitespace character and no control character. "Text" also allows tab, line feed and carriage return. "IDs" is an array of positive integers. "Labels" is an array of non-blank strings. `state_event` is `close` or `reopen`. `due_date` is `YYYY-MM-DD`.

| Operation | Request | Input besides the project | Output |
|---|---|---|---|
| `mergeRequestComment` | `POST /api/v4/projects/<project>/merge_requests/<iid>/notes` | `mergeRequestIid` (positive integer or digit string), `body` (non-blank, at most 1,000,000 characters) | `{ noteId: integer, body: string, createdAt: string or null }` |
| `pipelineTrigger` | `POST /api/v4/projects/<project>/pipeline` | `ref` (non-blank), `variables` (object of string values; keys non-blank, no control characters) | pipeline |
| `pipelineGetStatus` | `GET /api/v4/projects/<project>/pipelines/<id>` | `pipelineId` | pipeline |
| `getMergeRequest` | `GET .../merge_requests/<iid>` | `mergeRequestIid` | merge request |
| `createMergeRequest` | `POST .../merge_requests` | `source_branch`, `target_branch`, `title` (non-blank); optional `description` (text, may be empty), `assignee_ids`, `reviewer_ids`, `labels`, `remove_source_branch` (boolean) | merge request |
| `updateMergeRequest` | `PUT .../merge_requests/<iid>` | `mergeRequestIid`; at least one of `title`, `description`, `state_event`, `assignee_ids`, `reviewer_ids`, `labels` | merge request |
| `mergeMergeRequest` | `PUT .../merge_requests/<iid>/merge` | `mergeRequestIid`; optional `merge_commit_message` (text, not empty), `should_remove_source_branch` (boolean) | merge request |
| `createIssue` | `POST .../issues` | `title`; optional `description`, `labels`, `assignee_ids`, `milestone_id` (positive integer), `due_date` | issue |
| `updateIssue` | `PUT .../issues/<iid>` | `issueIid`; at least one of `title`, `description`, `state_event`, `labels`, `assignee_ids`, `due_date` | issue |
| `createRelease` | `POST .../releases` | `name`, `tag_name` (non-blank), `description` (text, may be empty); optional `ref`, `released_at` (a date the runtime parses, such as ISO 8601), `assets.links` (array of `{ name, url, link_type? }`; `url` starts `http://` or `https://`; `link_type` is `other`, `runbook`, `image` or `package`) | release |
| `getProject` | `GET /api/v4/projects/<project>` | none | project |

Output shapes. Missing values become empty strings, and numbers are converted with `Number`.

| Shape | Fields |
|---|---|
| pipeline | `pipelineId` integer, `projectId` integer or null, `status`, `ref`, `sha`, `webUrl` strings, `createdAt` and `updatedAt` string or null |
| merge request | `id`, `iid` integer; `title`, `state` (`opened`, `closed`, `locked`, `merged`), `source_branch`, `target_branch`, `web_url` strings; `author` `{ id, username }` or null |
| issue | `id`, `iid` integer; `title`, `state` (`opened`, `closed`), `web_url` strings; `labels` array of string |
| release | `name`, `tag_name`, `description`, `released_at` strings |
| project | `id` integer; `name`, `path_with_namespace`, `web_url`, `default_branch` strings |

A sender answer maps to an error in this order: 429, or 403 with header `ratelimit-remaining` of `0`, gives `GITLAB_RATE_LIMITED`; 401 or 403 gives `GITLAB_AUTH_FAILED`; 404 gives `GITLAB_NOT_FOUND`; for `createMergeRequest`, `updateMergeRequest` and `mergeMergeRequest` only, 405 or 409 gives `GITLAB_MR_NOT_MERGEABLE`; any other status outside 200 to 299, and a 2xx answer that is not JSON or not an object, gives `GITLAB_API_ERROR`. A 204 or empty body is read as no object and also gives `GITLAB_API_ERROR`.

**Example**: `snippets/illustrative/comment-on-merge-request.ts`, `trigger-pipeline.ts`, `get-pipeline-status.ts`, `create-merge-request.ts`

## 3. Routes

`openapi.yaml` declares these at `<gateway-url>/@<project-slug>/extensions/gitlab/api` followed by the path. The manifest points its runtime API at that file and has no function, so no code in this repository answers them. The declared bodies are `application/json` objects with any fields; the declared answers are `200` with any object, or `4XX` and `5XX` with an error envelope.

| Route | Operation id | Matching export |
|---|---|---|
| `POST /install` | `install` | `installStart` (refuses) |
| `POST /uninstall` | `uninstall` | `uninstall` |
| `POST /merge-requests/{mr_iid}/comments` | `merge_request_comment` | `mergeRequestComment` |
| `POST /pipelines/trigger` | `pipeline_trigger` | `pipelineTrigger` |
| `GET /pipelines/{pipeline_id}` | `pipeline_get_status` | `pipelineGetStatus` |

Handle method for each route, declared in `openapi.yaml` as `x-k9o-method`:

- `POST /install`: Handle method: `lifecycle.install`
- `POST /uninstall`: Handle method: `lifecycle.uninstall`
- `POST /merge-requests/{mr_iid}/comments`: Handle method: `mergeRequests.comment`
- `POST /pipelines/trigger`: Handle method: `pipelines.trigger`
- `GET /pipelines/{pipeline_id}`: Handle method: `pipelines.status`

## 4. Tables

None. The extension declares no tables, no migrations and no grants.

## 5. Schedules

None.

## 6. Settings

None.

## 7. Events the extension writes

None.

## 8. Errors

Thrown as `ExtensionError` with `code`, `message` and `details`. None carries an HTTP status or a `reason`.

| Code | When | `details` | Retry |
|---|---|---|---|
| `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE` | `installStart`, `installComplete`, `handleWebhook`, or an operation that uses the default sender. | none | No. Pass a sender to an operation. |
| `GITLAB_VALIDATION_ERROR` | Input broke a rule in section 2. The message names the field. | none | After you fix the input. |
| `GITLAB_RATE_LIMITED` | The sender answered 429, or 403 with `ratelimit-remaining: 0`. | `status`, `retryAfter` (header value or `null`), `path` | After `retryAfter`. |
| `GITLAB_AUTH_FAILED` | The sender answered 401 or 403. | `status`, `path` | After the credential is fixed. |
| `GITLAB_NOT_FOUND` | The sender answered 404. | `status`, `path` | No. |
| `GITLAB_MR_NOT_MERGEABLE` | The sender answered 405 or 409 to a create, update or merge of a merge request. | `status`, `path`, `body` (first 500 characters) | After the merge request state changes. |
| `GITLAB_API_ERROR` | Any other non-2xx answer, or an answer that is not a JSON object. | `status`, `path`, `body` (first 500 characters) | A 5xx may succeed on a later call. |

The error envelope in `openapi.yaml` lists the codes `K9O_VALIDATION_ERROR`, `K9O_UNAUTHORIZED`, `K9O_FORBIDDEN`, `K9O_NOT_FOUND`, `K9O_RATE_LIMITED`, `K9O_BFF_INTERNAL_ERROR`, `K9O_WEBHOOK_SIGNATURE_INVALID`, `GITLAB_TOKEN_INVALID`, `GITLAB_PROJECT_NOT_FOUND` and `GITLAB_RATE_LIMITED`. The exports throw only the `GITLAB_*` codes in the table above; of the envelope's codes only `GITLAB_RATE_LIMITED` is also thrown.
