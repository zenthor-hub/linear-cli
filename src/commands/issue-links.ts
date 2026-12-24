import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  ISSUE_ATTACHMENTS_QUERY,
  ISSUE_BY_BRANCH_QUERY,
  type IssueAttachmentsResult,
  type IssueByBranchResult,
  type IssueSummary,
} from "../graphql/documents.ts";
import { fetchNodes } from "../graphql/paginate.ts";
import { renderTable } from "../output/format.ts";
import { whoami } from "./auth.ts";
import { getIssue, parsePositiveLimit } from "./issues.ts";
import { credentialOptions } from "./shared.ts";

interface IssueReadOptions {
  debug?: boolean;
  branch?: string;
}

// Match the raw path so URL normalization cannot change the workspace or host.
const ISSUE_URL =
  /^https:\/\/linear\.app\/([a-z0-9_-]+)\/issue\/([a-z][a-z0-9]*-\d+)(?:\/([^/?#\\\s]+))?\/?(?:[?#].*)?$/i;

/** Keep branch and URL resolution out of the resolver shared by mutations. */
export async function getIssueForRead(
  ref: string | undefined,
  { branch, debug }: IssueReadOptions = {},
): Promise<IssueSummary> {
  if (branch !== undefined) {
    if (ref !== undefined || !branch || /[\s:?]/.test(branch)) {
      throw new ConfigError("Supply a Git branch with --branch and omit the issue argument.");
    }
    const { issueVcsBranchSearch: match } = await executeGraphql<IssueByBranchResult>(
      ISSUE_BY_BRANCH_QUERY,
      { branchName: branch },
      await credentialOptions(debug),
    );
    if (!match || match.archivedAt || match.trashed) {
      throw new ConfigError("No active issue found for this Git branch.");
    }
    const issue = await getIssue(match.identifier, { debug });
    if (issue.id !== match.id) throw new ConfigError("Branch lookup returned a different issue.");
    return issue;
  }

  if (!ref) throw new ConfigError("Supply an issue identifier, UUID, Linear URL or --branch.");
  if (/^[a-z0-9-]+$/i.test(ref)) return getIssue(ref, { debug });

  const [, workspace, identifier, slug] = ISSUE_URL.exec(ref) ?? [];
  if (!workspace || !identifier || (slug && /^(?:\.|%2e){1,2}$/i.test(slug))) {
    throw new ConfigError("Expected https://linear.app/<workspace>/issue/<identifier>.");
  }
  const { organization } = await whoami({ debug });
  if (organization.urlKey.toLowerCase() !== workspace.toLowerCase()) {
    throw new ConfigError("Issue URL belongs to a different workspace. Check --profile.");
  }
  const issue = await getIssue(identifier, { debug });
  if (ISSUE_URL.exec(issue.url)?.[1]?.toLowerCase() !== workspace.toLowerCase()) {
    throw new ConfigError("The returned issue does not match the URL workspace.");
  }
  return issue;
}

// Emit only a canonical PR URL. Other attachment URLs can contain signed paths or tokens.
const GITHUB_PR =
  /^https:\/\/github\.com\/([a-z0-9-]+)\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)\/?(?:[?#].*)?$/i;

function githubPullRequestUrl(url: string): string | null {
  const [, owner, repo, number] = GITHUB_PR.exec(url) ?? [];
  if (!repo || repo === "." || repo === "..") return null;
  return `https://github.com/${owner}/${repo}/pull/${number}`;
}

type AttachmentSummary = {
  id: string;
  sourceType: string | null;
  createdAt: string;
  githubPullRequestUrl: string | null;
};

export async function listIssueAttachments(
  ref: string | undefined,
  options: IssueReadOptions & { githubPrs?: boolean; limit?: number } = {},
) {
  const limit = parsePositiveLimit(options.limit) ?? 50;
  const { id, identifier } = await getIssueForRead(ref, options);
  const cursors = new Set<string>();
  const matches = await fetchNodes<AttachmentSummary, IssueAttachmentsResult>(
    ISSUE_ATTACHMENTS_QUERY,
    (data) => {
      if (!data.issue) throw new ConfigError("Issue unavailable while listing attachments.");
      const { nodes, pageInfo } = data.issue.attachments;
      const { hasNextPage, endCursor } = pageInfo;
      if (hasNextPage) {
        if (!endCursor || cursors.has(endCursor)) {
          throw new ConfigError("Invalid attachment pagination cursor.");
        }
        cursors.add(endCursor);
      }
      return {
        pageInfo,
        nodes: nodes.map(({ id, sourceType, createdAt, url }) => ({
          id,
          sourceType,
          createdAt,
          githubPullRequestUrl: githubPullRequestUrl(url),
        })),
      };
    },
    await credentialOptions(options.debug),
    { id },
    {
      limit: limit + 1,
      match: options.githubPrs ? (node) => node.githubPullRequestUrl !== null : undefined,
      maxPagesExceededMessage: "Attachment pagination exceeded the page limit.",
    },
  );
  return {
    issue: { id, identifier },
    attachments: matches.slice(0, limit),
    hasMore: matches.length > limit,
  };
}

export function formatIssueAttachments(
  data: Awaited<ReturnType<typeof listIssueAttachments>>,
): string {
  const { issue, attachments, hasMore } = data;
  const table = renderTable(attachments, ["id", "sourceType", "createdAt", "githubPullRequestUrl"]);
  return `${issue.identifier} attachments (${attachments.length}${hasMore ? ", more available" : ""})\n${table}`;
}
