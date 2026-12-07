/**
 * ExtensionError — typed error envelope.
 *
 * Extension-emitted errors carry a typed `<SLUG_SCREAMING>_*` code via the
 * envelope shape declared in openapi.yaml K9oErrorEnvelope component.
 * Tests using `.rejects.toThrow("<message>")` continue to pass because
 * ExtensionError extends Error and preserves the original message.
 *
 * Error code rules:
 *  - Extension errors use `<SLUG_SCREAMING_CASE>_*` prefix in code field
 *  - Gateway-substrate errors use `K9O_*` prefix (extension correctly doesn't emit those)
 */

export class ExtensionError extends Error {
  constructor(
    public readonly code: string,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? code);
    this.name = "ExtensionError";
  }
}

/**
 * GITLAB_* codes emitted by the outbound operations (src/outbound.ts).
 * Pre-existing install-path code still uses string literals; both resolve to
 * the same `GITLAB_*` namespace.
 */
export const GitlabErrorCode = {
  VALIDATION_ERROR: "GITLAB_VALIDATION_ERROR",
  AUTH_FAILED: "GITLAB_AUTH_FAILED",
  NOT_FOUND: "GITLAB_NOT_FOUND",
  RATE_LIMITED: "GITLAB_RATE_LIMITED",
  API_ERROR: "GITLAB_API_ERROR",
  MR_NOT_MERGEABLE: "GITLAB_MR_NOT_MERGEABLE",
  CREDENTIAL_BROKER_UNAVAILABLE: "GITLAB_CREDENTIAL_BROKER_UNAVAILABLE",
} as const;
