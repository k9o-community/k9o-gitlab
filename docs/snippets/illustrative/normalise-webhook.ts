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
