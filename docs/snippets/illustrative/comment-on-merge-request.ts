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
