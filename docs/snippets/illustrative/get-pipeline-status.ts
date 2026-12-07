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
