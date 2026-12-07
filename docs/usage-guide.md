# GitLab usage guide

Tasks, in the order you do them. The operations are in the [API reference](api-reference.md); the placeholders are in the [README](README.md#8-placeholders). Every snippet imports from the package `@k9o-ext/gitlab`. The extension serves no route, so each task calls an export.

| Placeholder | Meaning |
|---|---|
| `<x-gitlab-event-header-value>` | The value of the `X-Gitlab-Event` header of the delivery, such as `Merge Request Hook`. |
| `<comment-text>` | The comment, 1 to 1,000,000 characters, not blank. |
| `<branch-or-tag>`, `<source-branch>`, `<target-branch>` | Git ref names. No control characters. |
| `<variable-name>`, `<variable-value>` | A pipeline variable. The value is a string. |
| `Number("<pipeline-id>")` | The numeric pipeline id. |
| `<title>`, `<label>` | A merge request title and label. |
| `<gitlab-application-id>`, `<redirect-uri>`, `<state>`, `<s256-code-challenge>` | The GitLab application id, your callback address, a random state string and the S256 challenge of your code verifier. |

## Contents

1. [Parse a webhook delivery](#1-parse-a-webhook-delivery)
2. [Read the merge request and pipeline rows of an event](#2-read-the-merge-request-and-pipeline-rows-of-an-event)
3. [Comment on a merge request](#3-comment-on-a-merge-request)
4. [Trigger a pipeline and read its status](#4-trigger-a-pipeline-and-read-its-status)
5. [Open a merge request](#5-open-a-merge-request)
6. [Build an authorization URL](#6-build-an-authorization-url)
7. [Install and webhook entry points](#7-install-and-webhook-entry-points)

## 1. Parse a webhook delivery

**Goal**: turn the headers and body of a GitLab webhook delivery into one typed event.

**Before you start**: you receive the delivery somewhere else and have verified it. The extension receives no webhook and checks no signature.

1. Call `normaliseWebhook(eventHeader, eventIdHeader, payload)`. Pass the `X-Gitlab-Event` value, the event id header if you have one (otherwise `undefined`), and the parsed JSON body.

`snippets/illustrative/normalise-webhook.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Turn the headers and JSON body of a GitLab webhook delivery into one typed event.
// Pure function: it checks no signature and holds no secret. Verify the delivery before you call it.

import { normaliseWebhook } from "@k9o-ext/gitlab";

const eventHeader = "<x-gitlab-event-header-value>";
const eventIdHeader: string | undefined = undefined;
const payload = {
  project: { path_with_namespace: "<group>/<project>" },
  object_attributes: { id: 1 },
};

const event = normaliseWebhook(eventHeader, eventIdHeader, payload);

// event.eventType is "push", "tag_push", "merge_request", "pipeline", "deployment", "issue", "note" or "unknown".
console.log(event.eventType, event.gitlabProject, event.eventId, event.receivedAtMs);
```

**Check**: `eventType` is one of `push`, `tag_push`, `merge_request`, `pipeline`, `deployment`, `issue`, `note` or `unknown`. `gitlabProject` is the body's `project.path_with_namespace`, or `project.full_path`, or an empty string. `eventId` is the id header, else `object_attributes.id`, else `after`, else the current time in milliseconds.

**When it goes wrong**:

- `eventType` is `unknown`: the header is missing or not one of the seven names. Pass the header exactly as GitLab sends it, for example `Push Hook`.
- `gitlabProject` is empty: the body has no `project` object. Event types such as `deployment` carry the project elsewhere; read it from `payload`.

**Next**: [read the rows of an event](#2-read-the-merge-request-and-pipeline-rows-of-an-event).

## 2. Read the merge request and pipeline rows of an event

**Goal**: get a flat merge request row or pipeline row from an event.

**Before you start**: you have an event from task 1.

1. Call `processEvent(event)`. It returns `{ rawRow, mrRow, pipelineRow }`. It stores nothing.

`snippets/illustrative/process-event.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Split a normalised event into the merge request row and the pipeline row it carries.
// Nothing is stored: the function returns the rows and the caller decides what to do with them.

import { normaliseWebhook, processEvent } from "@k9o-ext/gitlab";

const eventHeader = "<x-gitlab-event-header-value>";
const payload: Record<string, unknown> = JSON.parse(process.env["GITLAB_WEBHOOK_BODY"] ?? "{}");

const { rawRow, mrRow, pipelineRow } = processEvent(normaliseWebhook(eventHeader, undefined, payload));

// mrRow is null unless eventType is "merge_request"; pipelineRow is null unless it is "pipeline".
// Either one is also null when the body has no object_attributes.
if (mrRow !== null) console.log(mrRow.gitlabProject, mrRow.iid, mrRow.state, mrRow.webUrl);
if (pipelineRow !== null) console.log(pipelineRow.pipelineId, pipelineRow.status, pipelineRow.durationSeconds);
console.log(rawRow.eventType);
```

**Check**: for a `merge_request` event `mrRow` holds `gitlabProject`, `iid`, `globalId`, `title`, `state`, `authorUsername`, `sourceBranch`, `targetBranch`, `webUrl` and three timestamps. For a `pipeline` event `pipelineRow` holds `pipelineId`, `status`, `ref`, `sha`, `source`, `durationSeconds`, `webUrl`, `lastEventAt` and `createdAtGitlab`. Any other event gives `null` for both.

**When it goes wrong**: both rows are `null` for a merge request or pipeline event. The body has no `object_attributes`. Check what you passed as `payload`.

**Next**: [comment on a merge request](#3-comment-on-a-merge-request).

## 3. Comment on a merge request

**Goal**: add a note to a merge request.

**Before you start**: you have a sender ([README section 3](README.md#3-requirements)) or you accept the refusal. Without a sender the call validates its input and then throws `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE`.

1. Call `mergeRequestComment({ projectPath | projectId, mergeRequestIid, body }, sender)`. Give exactly one of `projectPath` and `projectId`.

`snippets/illustrative/comment-on-merge-request.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Add a comment to a merge request. The default sender refuses every call, so this throws
// GITLAB_CREDENTIAL_BROKER_UNAVAILABLE after the input is validated and before any request is made.

import { mergeRequestComment } from "@k9o-ext/gitlab";

try {
  const note = await mergeRequestComment({
    projectPath: "<group>/<project>",
    mergeRequestIid: 1,
    body: "<comment-text>",
  });
  console.log(note.noteId, note.createdAt);
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  if (code === "GITLAB_CREDENTIAL_BROKER_UNAVAILABLE") {
    console.error("No GitLab call can be made from the extension.");
  } else if (code === "GITLAB_VALIDATION_ERROR") {
    console.error("Fix the input:", error instanceof Error ? error.message : "");
  } else {
    throw error;
  }
}
```

**Check**: with a working sender the call returns `{ noteId, body, createdAt }`.

**When it goes wrong**:

- `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE`: no sender was passed. No request was made.
- `GITLAB_VALIDATION_ERROR`: the body is blank or over 1,000,000 characters, or the project reference is wrong. Nothing was sent.
- `GITLAB_NOT_FOUND`: your sender got a 404 for the project or the merge request.

**Next**: [trigger a pipeline](#4-trigger-a-pipeline-and-read-its-status).

## 4. Trigger a pipeline and read its status

**Goal**: start a pipeline on a ref and read its status.

**Before you start**: you have a sender.

1. Call `pipelineTrigger({ projectId | projectPath, ref, variables? }, sender)`. Each variable is sent as an `env_var`.

`snippets/illustrative/trigger-pipeline.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Start a pipeline on a branch or tag, with optional variables. Pass a sender that implements the
// authenticated-send interface; without one the default sender refuses with GITLAB_CREDENTIAL_BROKER_UNAVAILABLE.

import { pipelineTrigger, type AuthenticatedSender } from "@k9o-ext/gitlab";

declare const sender: AuthenticatedSender; // your sender

const pipeline = await pipelineTrigger(
  {
    projectId: <gitlab-project-id>,
    ref: "<branch-or-tag>",
    variables: { "<variable-name>": "<variable-value>" },
  },
  sender,
);

console.log(pipeline.pipelineId, pipeline.status, pipeline.webUrl);
```

2. Call `pipelineGetStatus({ projectId | projectPath, pipelineId }, sender)` with the `pipelineId` from step 1.

`snippets/illustrative/get-pipeline-status.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Read the status of one pipeline. Pass a sender that implements the authenticated-send interface.

import { pipelineGetStatus, type AuthenticatedSender } from "@k9o-ext/gitlab";

declare const sender: AuthenticatedSender; // your sender

try {
  const pipeline = await pipelineGetStatus({ projectPath: "<group>/<project>", pipelineId: Number("<pipeline-id>") }, sender);
  console.log(pipeline.status, pipeline.ref, pipeline.sha, pipeline.updatedAt);
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  // GITLAB_NOT_FOUND: no such pipeline. GITLAB_RATE_LIMITED: wait for the time in the error details, then retry.
  console.error(code);
}
```

**Check**: both calls return `{ pipelineId, projectId, status, ref, sha, webUrl, createdAt, updatedAt }`. `status` is the string GitLab returns, such as `pending` or `success`.

**When it goes wrong**:

- `GITLAB_RATE_LIMITED`: your sender returned 429, or 403 with `ratelimit-remaining: 0`. `details.retryAfter` holds the `retry-after` header or `null`.
- `GITLAB_AUTH_FAILED`: your sender returned 401 or 403.
- `GITLAB_VALIDATION_ERROR`: `ref` is blank, or a variable key is blank or its value is not a string.

**Next**: [open a merge request](#5-open-a-merge-request).

## 5. Open a merge request

**Goal**: create a merge request from one branch to another.

**Before you start**: you have a sender. The same shape serves `updateMergeRequest`, `mergeMergeRequest`, `getMergeRequest`, `createIssue`, `updateIssue`, `createRelease` and `getProject`; their fields are in the reference.

1. Call `createMergeRequest({ projectId | projectPath, source_branch, target_branch, title, ... }, sender)`.

`snippets/illustrative/create-merge-request.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Open a merge request. Pass a sender that implements the authenticated-send interface.

import { createMergeRequest, type AuthenticatedSender } from "@k9o-ext/gitlab";

declare const sender: AuthenticatedSender; // your sender

try {
  const mergeRequest = await createMergeRequest(
    {
      projectPath: "<group>/<project>",
      source_branch: "<source-branch>",
      target_branch: "<target-branch>",
      title: "<title>",
      labels: ["<label>"],
    },
    sender,
  );
  console.log(mergeRequest.iid, mergeRequest.state, mergeRequest.web_url);
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  // GITLAB_MR_NOT_MERGEABLE: GitLab answered 405 or 409, for example a merge request already exists for the branch.
  console.error(code);
}
```

**Check**: the call returns `{ id, iid, title, state, source_branch, target_branch, author, web_url }`. `author` is `null` when GitLab gives none.

**When it goes wrong**: `GITLAB_MR_NOT_MERGEABLE` means your sender got 405 or 409. Read `details.body`, the first 500 characters of GitLab's answer.

**Next**: [build an authorization URL](#6-build-an-authorization-url).

## 6. Build an authorization URL

**Goal**: get the GitLab address that starts the authorization code flow with PKCE.

**Before you start**: you have a GitLab application id, a redirect address registered on it, a state string and the S256 challenge of a code verifier you keep.

1. Call `authorizationUrl(config, state, codeChallenge)`. It is exported from `src/oauth.ts`, not from the package entry point.

`snippets/illustrative/build-authorization-url.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Build the GitLab authorization URL for the code flow with PKCE. The function only builds a string:
// it sends nothing and exchanges no code. The code verifier and the state are yours to generate and keep.

import { authorizationUrl } from "@k9o-ext/gitlab/src/oauth.ts";

const url = authorizationUrl(
  {
    baseUrl: "<gitlab-base-url>",
    clientId: "<gitlab-application-id>",
    redirectUri: "<redirect-uri>",
  },
  "<state>",
  "<s256-code-challenge>",
);

console.log(url);
```

**Check**: the URL starts with `<gitlab-base-url>/oauth/authorize?` and carries `client_id`, `redirect_uri`, `response_type=code`, `state`, `scope` (space separated) and `code_challenge_method=S256`. A trailing `/` on the base address is dropped. Without `scopes` the URL asks for `api read_user read_repository`.

**When it goes wrong**: the extension cannot exchange the code or store the token that results. That step runs outside it.

**Next**: [install and webhook entry points](#7-install-and-webhook-entry-points).

## 7. Install and webhook entry points

**Goal**: know what `installStart`, `installComplete` and `handleWebhook` do.

1. Call any of them, with any arguments.

`snippets/illustrative/install-refuses.ts`

Illustrative: shows the shape of the call. Replace the placeholders for your project.

```ts
// Install and webhook entry points refuse. Calling one throws GITLAB_CREDENTIAL_BROKER_UNAVAILABLE.

import { installStart } from "@k9o-ext/gitlab";

try {
  await installStart();
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  console.error(code); // GITLAB_CREDENTIAL_BROKER_UNAVAILABLE
}
```

**Check**: each throws `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE` and does nothing else. `uninstall()` returns without effect, because nothing is held.

**When it goes wrong**: nothing here can succeed. To react to GitLab events, deliver the webhook to your own code and use [task 1](#1-parse-a-webhook-delivery).
