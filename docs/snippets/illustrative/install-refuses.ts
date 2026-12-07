// Install and webhook entry points refuse. Calling one throws GITLAB_CREDENTIAL_BROKER_UNAVAILABLE.

import { installStart } from "@k9o-ext/gitlab";

try {
  await installStart();
} catch (error) {
  const code = error instanceof Error && "code" in error ? String(error.code) : "UNKNOWN";
  console.error(code); // GITLAB_CREDENTIAL_BROKER_UNAVAILABLE
}
