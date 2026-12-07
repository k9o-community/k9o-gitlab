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
