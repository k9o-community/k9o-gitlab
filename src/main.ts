/**
 * k9o-gitlab: install and webhook handling RETIRED.
 *
 * No extension holds a long-lived credential or a bearer token, not even a
 * short-lived one. The platform's credential service is to run the OAuth code
 * exchange and every token refresh and to attach credentials to outbound calls;
 * that service is not available yet. Until it is, install and webhook handling
 * refuse rather than store secrets. The outbound operations in outbound.ts
 * refuse for the same reason.
 *
 * What remains here is credential-free: the authorization-URL builder (oauth.ts),
 * the webhook normalisers and row extractors (webhook.ts), and processEvent.
 */

import { ExtensionError, GitlabErrorCode } from "./error.ts";
import {
  normaliseWebhook,
  extractMrRow,
  extractPipelineRow,
  type NormalisedEvent,
} from "./webhook.ts";

/** Why every credential-handling entry point refuses. */
export const RETIRED_MESSAGE =
  "GitLab install and webhook handling are retired until the platform's credential service is available. An extension may not hold a client secret, webhook secret or OAuth token, so the OAuth code exchange, token refresh and authenticated send must run in the platform, which does not offer them yet.";

// Re-exported for tests
export { normaliseWebhook };

// Outbound operations (behind the authenticated-send seam; refuse by default).
export {
  mergeRequestComment,
  pipelineTrigger,
  pipelineGetStatus,
  getMergeRequest,
  createMergeRequest,
  updateMergeRequest,
  mergeMergeRequest,
  createIssue,
  updateIssue,
  createRelease,
  getProject,
  refusingSender,
  GITLAB_API_ROLE,
  type AuthenticatedSender,
  type SenderRequest,
  type SenderResponse,
} from "./outbound.ts";

function retired(): ExtensionError {
  return new ExtensionError(GitlabErrorCode.CREDENTIAL_BROKER_UNAVAILABLE, RETIRED_MESSAGE);
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installStart(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: refuses. See RETIRED_MESSAGE. */
export async function installComplete(..._args: unknown[]): Promise<never> {
  throw retired();
}

/** Retired: nothing is held, so there is nothing to clear. */
export function uninstall(): void {}

/** Retired: refuses. At runtime the gateway verifies webhook tokens. */
export async function handleWebhook(..._args: unknown[]): Promise<never> {
  throw retired();
}

/**
 * processEvent — write a normalised event to gitlab_events + materialise
 * entity-table rows for known types.
 *
 * Pure: no network, no credential. Persistence is deferred; the entity extraction
 * is exercised here to validate the row shapes.
 */
export function processEvent(event: NormalisedEvent): {
  rawRow: NormalisedEvent;
  mrRow: ReturnType<typeof extractMrRow>;
  pipelineRow: ReturnType<typeof extractPipelineRow>;
} {
  return {
    rawRow: event,
    mrRow: extractMrRow(event),
    pipelineRow: extractPipelineRow(event),
  };
}
