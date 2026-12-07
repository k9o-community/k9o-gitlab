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
