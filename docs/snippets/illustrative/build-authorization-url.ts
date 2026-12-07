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
