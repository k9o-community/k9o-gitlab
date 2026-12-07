# GitLab

GitLab is a connector for Pathmaker Workflows that parses GitLab webhook deliveries into typed events and holds typed operations for merge requests, issues, releases, projects and pipelines on gitlab.com or a self-hosted GitLab. The extension holds no GitLab credential, so it cannot be installed and every GitLab call it builds refuses before a request is made.

## Contents

1. [Quick start](#1-quick-start)
2. [What it does and does not do](#2-what-it-does-and-does-not-do)
3. [Requirements](#3-requirements)
4. [Install and configure](#4-install-and-configure)
5. [Troubleshooting](#5-troubleshooting)
6. [What it stores and where it sends data](#6-what-it-stores-and-where-it-sends-data)
7. [Limits](#7-limits)
8. [Placeholders](#8-placeholders)
9. [Where to go next](#9-where-to-go-next)

## 1. Quick start

There is nothing to install or configure ([section 4](#4-install-and-configure)). No project route works, so the shortest path to a visible result is the parser, which is a plain function: `snippets/illustrative/normalise-webhook.ts`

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

The call returns `{ eventType, gitlabProject, eventId, payload, receivedAtMs }`. The header `Push Hook` gives `push`, and any header the extension does not know gives `unknown`. For the other calls see the [usage guide](usage-guide.md).

## 2. What it does and does not do

It does:

- Turn the `X-Gitlab-Event` header and JSON body of a webhook delivery into one event with a type, a project path, an event id and a receive time (`normaliseWebhook`), and split that event into a merge request row and a pipeline row (`processEvent`).
- Build the GitLab authorization URL for the code flow with PKCE (`authorizationUrl`). It sends nothing.
- Validate the input of 11 GitLab operations and shape the request and the answer for each: comment on a merge request, trigger a pipeline, read a pipeline, and get, create, update and merge a merge request, create and update an issue, create a release and get a project.

It does not:

- Install. `installStart`, `installComplete` and `handleWebhook` throw `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE`.
- Make any GitLab call. The default sender throws the same error and no request leaves the extension. An operation runs only with a sender you pass in.
- Serve a route. The manifest names `openapi.yaml`, which declares routes, but the extension has no function and no code in the repository handles a request at those paths.
- Receive webhooks, verify their signature or hold a webhook secret. It declares no webhook ingress and no hooks.
- Run a schedule, refresh a token, exchange an OAuth code or hold an OAuth token, a personal access token or a client secret.
- Store anything. It declares no tables and requests no permissions.

Routes and exports: `openapi.yaml` declares `POST /install`, `POST /uninstall`, `POST /merge-requests/{mr_iid}/comments`, `POST /pipelines/trigger` and `GET /pipelines/{pipeline_id}` at `<gateway-url>/@<project-slug>/extensions/gitlab/api` followed by the path, for example `<gateway-url>/@<project-slug>/extensions/gitlab/api/install`. Nothing handles them: the extension has no function, so a call to those paths is not answered by this code. The same operations exist as exports of `src/main.ts`, listed in the [API reference](api-reference.md#1-exports).

## 3. Requirements

- A Pathmaker Workflows project. The extension has no settings and needs no plan feature.
- Bun to run its tests. The package name is `@k9o-ext/gitlab` and its entry point is `src/main.ts`.
- For an operation to run: a sender object with a `send(role, request)` method that attaches the GitLab credential for the role `gitlab_api` and returns `{ status, headers, body }`. You supply it; the extension supplies none that works.

## 4. Install and configure

There is nothing to install or configure. The extension declares no settings, no secrets and no `requires` entry, and its install entry points throw `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE`.

## 5. Troubleshooting

| You see | Cause | Fix |
|---|---|---|
| `GITLAB_CREDENTIAL_BROKER_UNAVAILABLE` | You called an install or webhook entry point, or an operation without a sender. | Pass a sender to the operation. Install and webhook handling have no workaround. |
| `GITLAB_VALIDATION_ERROR` | The input broke a rule, such as both `projectId` and `projectPath`, or an empty body. | Read the message and the [reference](api-reference.md#2-operations). |
| `GITLAB_RATE_LIMITED` | Your sender returned 429, or 403 with `ratelimit-remaining: 0`. | Wait for the `retryAfter` value in the error details. |
| `GITLAB_AUTH_FAILED` | Your sender returned 401 or 403. | Check the credential behind the role. |
| A request to a path in `openapi.yaml` gets no answer from this extension | No function serves it. | Call the exports instead. |

## 6. What it stores and where it sends data

Stores: nothing. It declares no tables, no migrations and no grants.

Sends: nothing. The default sender throws before any network call. An operation builds a path-relative request such as `/api/v4/projects/<id>/pipeline` and hands it to the sender you pass; the destination host is the sender's concern.

## 7. Limits

| Limit | Value |
|---|---|
| Merge request comment | 1,000,000 characters |
| Error `details.body` | first 500 characters of the GitLab answer, then `...` |
| Authorization scopes when none are given | `api read_user read_repository` |

The extension sets no request rate limit of its own.

## 8. Placeholders

| Placeholder | Meaning |
|---|---|
| `<gateway-url>`, `<project-slug>` | The project's gateway URL and slug. |
| `<group>/<project>` | A GitLab project path, such as a group, optional subgroups and a project name. |
| `<gitlab-project-id>` | The numeric GitLab project id. Give either an id or a path, never both. |
| `<gitlab-base-url>` | The address of the GitLab instance, `https://gitlab.com` or your own. |
| `<your-authenticated-sender>` | An object that implements `AuthenticatedSender` ([section 3](#3-requirements)). |

## 9. Where to go next

- [Usage guide](usage-guide.md): parse a webhook, read a pipeline, comment, open a merge request, build an authorization URL.
- [API reference](api-reference.md): every export, route, error and limit.
