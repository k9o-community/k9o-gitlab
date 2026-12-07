/**
 * k9o-gitlab — GitLab connector, NOT INSTALLABLE in this version.
 *
 * RETIRED: an extension holds no long-lived credential
 * or bearer token, so install (OAuth code exchange, token refresh) and incoming
 * webhook handling are retired until the platform's credential service exists.
 * The outbound operations (MR comment, pipeline trigger, pipeline status) are
 * implemented behind the authenticated-send seam in src/outbound.ts and refuse
 * for the same reason.
 *
 * Ported from root B (src/gitlab.ts), behind the same seam, refusing the same
 * way: getMergeRequest, createMergeRequest, updateMergeRequest,
 * mergeMergeRequest, createIssue, updateIssue, createRelease, getProject. Root
 * B's getPipeline and triggerPipeline were not ported; pipelineGetStatus and
 * pipelineTrigger already do those jobs. PENDING: the GitLab credential shape
 * (OAuth or PAT) is not settled, so there is no `requires` entry.
 *
 * This version ships WITHOUT `hooks` and
 * WITHOUT `webhookIngress`. Declaring hooks requires
 * surfaces.runtime_api.function, which no repo has. The credential-free
 * normalise code in src/webhook.ts is kept, unwired.
 *
 * Surfaces:
 *   - Runtime API `/api/gitlab` (OpenAPI spec at ./openapi.yaml). Install
 *     refuses; the outbound ops refuse.
 *   - No scheduled jobs: there is no token refresh scheduler or sync backfill.
 *
 * The extension declares no tables, no migrations and no grants: no code in this version writes to a table, so it holds no data of its own.
 */

import type { Manifest } from "@k9o/extension-manifest";
import { MANIFEST_VERSION_V2_LAUNCH } from "@k9o/extension-manifest";

type ListingExtension = {
  listing: {
    tagline: string;
    summary: string;
    description: string;
    documentation_url?: string;
    appIconUrl?: string;
    bannerUrl?: string;
    previewUrls?: readonly string[];
    categories_secondary: readonly string[];
    keywords: readonly string[];
  };
};

export const manifest: Manifest & ListingExtension = {
  manifest_version: MANIFEST_VERSION_V2_LAUNCH,
  slug: "gitlab",
  name: "GitLab",
  version: "1.0.6",
  publisher: {
    name: "Kilimanjaro",
    url: "https://kilimanjaro.dev"
  },
  description:
    "GitLab connector for Pathmaker Workflows. This version cannot be installed: install and webhook handling are retired until the platform's credential service is available.",
  permissions: [
    // No documents, collections, attributes or webhooks grants. This release ships no function, so nothing calls them; a webhook subscription needs a declared verification scheme and a handler first.
  ],
  surfaces: {
    console: null,
    runtime_api: { spec: "./openapi.yaml" },
    background_logic: {
      runtime_tier: "wasm",
    },
  },
  attribution: {
    built_by: "Kilimanjaro",
    function_category: "developer-tool",
  },
  listing: {
    documentation_url: "https://github.com/k9o-community/k9o-gitlab/docs/",
    tagline: "GitLab connector. Waiting on the credential service.",
    summary: "This version of the GitLab connector cannot be installed until the platform's credential service is available.",
    description: [
      "**GitLab connector for Pathmaker Workflows.** This version cannot be installed.",
      "",
      "Install and webhook handling are retired until the platform's credential service (OAuth code exchange, token refresh, authenticated send) is available. Extensions do not hold credentials themselves.",
      "",
      "Planned once the credential service exists: comment on merge requests, trigger pipelines and read pipeline status from Workflows, on gitlab.com or a self-hosted instance.",
      "",
      "Nothing in this version works today, and it does not react to incoming GitLab webhooks.",
    ].join("\n"),

    categories_secondary: ["developer-tools", "ci-cd", "gitlab"],
    keywords: ["gitlab", "ci-cd", "merge-request", "pipeline", "developer", "self-hosted"],
  },
};
