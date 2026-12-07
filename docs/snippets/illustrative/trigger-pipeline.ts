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
