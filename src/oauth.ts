/**
 * k9o-gitlab — OAuth 2.0 authorization-URL helper.
 *
 * Builds the browser redirect URL only (authorization-code grant + PKCE).
 * The code exchange and every token refresh run in the platform's credential
 * service, never in this extension, so nothing here takes a client secret or
 * handles a token. Both gitlab.com and self-hosted are supported via `baseUrl`.
 */

export type OAuthConfig = {
  baseUrl: string;        // "https://gitlab.com" or "https://gitlab.acme.internal"
  clientId: string;
  redirectUri: string;    // K9O-side callback that handles the code exchange
  scopes?: string[];      // default: ["api", "read_user", "read_repository"]
};

const DEFAULT_SCOPES = ["api", "read_user", "read_repository"];

/**
 * authorizationUrl — build the OAuth authorization redirect URL.
 *
 * State + PKCE code_challenge are caller-supplied (the K9O platform stores
 * the verifier in the user's install-flow session for verification on callback).
 */
export function authorizationUrl(
  config: OAuthConfig,
  state: string,
  codeChallenge: string,
): string {
  const scopes = config.scopes ?? DEFAULT_SCOPES;
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    state,
    scope: scopes.join(" "),
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${config.baseUrl.replace(/\/$/, "")}/oauth/authorize?${params.toString()}`;
}
