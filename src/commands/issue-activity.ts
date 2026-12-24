import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  ISSUES_BY_PR_QUERY,
  ISSUE_THREADS_QUERY,
  THREAD_REPLIES_QUERY,
  ISSUE_HISTORY_QUERY,
  type ThreadRoot,
  type ThreadTarget,
  type ThreadComment,
  type HistoryEntry,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { renderTable } from "../output/format.ts";
import { githubPullRequestUrl } from "./issue-links.ts";
import { checkRoot } from "./issue-threads.ts";
import { getIssue, parsePositiveLimit } from "./issues.ts";
import { credentialOptions } from "./shared.ts";

type Options = { limit?: number; after?: string; debug?: boolean };

async function collect<T>(
  limit: number,
  initial: string | undefined,
  size: number,
  page: (after: string | null, first: number) => Promise<Connection<T>>,
) {
  const nodes: T[] = [];
  if (initial !== undefined && !initial.trim())
    throw new ConfigError("Expected a non-empty --after cursor.");
  const seen = new Set<string>(initial ? [initial] : []);
  let after = initial ?? null;
  for (let i = 0; i < 100; i++) {
    const first = Math.min(size, limit - nodes.length);
    const result = await page(after, first);
    if (!Array.isArray(result?.nodes) || !result.pageInfo)
      throw new ConfigError("Invalid pagination metadata.");
    if (result.nodes.length > first)
      throw new ConfigError("Issue activity exceeded the requested page size.");
    nodes.push(...result.nodes);
    const { hasNextPage, endCursor } = result.pageInfo;
    if (hasNextPage === false) return { nodes, pageInfo: result.pageInfo };
    if (
      hasNextPage !== true ||
      typeof endCursor !== "string" ||
      !endCursor.trim() ||
      seen.has(endCursor)
    )
      throw new ConfigError("Invalid pagination cursor.");
    if (nodes.length === limit) return { nodes, pageInfo: result.pageInfo };
    seen.add(endCursor);
    after = endCursor;
  }
  throw new ConfigError("Issue activity exceeded the page limit.");
}

function bounded(value?: number) {
  const limit = parsePositiveLimit(value) ?? 50;
  if (limit > 500) throw new ConfigError("Maximum limit is 500.");
  return limit;
}

type PrMatch = {
  attachmentId: string;
  issue: {
    id: string;
    identifier: string;
    title: string;
    team: { key: string };
    state: { name: string };
    archivedAt: string | null;
    trashed: boolean | null;
  };
};

export async function listIssuesByPr(input: string, options: Options = {}) {
  const url = githubPullRequestUrl(input);
  if (!url)
    throw new ConfigError("Expected https://github.com/<owner>/<repo>/pull/<positive-number>.");
  const limit = bounded(options.limit);
  const auth = await credentialOptions(options.debug);
  return collect<PrMatch>(limit, options.after, 50, async (after, first) => {
    const { attachmentsForURL } = await executeGraphql<{ attachmentsForURL: Connection<PrMatch> }>(
      ISSUES_BY_PR_QUERY,
      { url, first, after },
      auth,
    );
    return attachmentsForURL;
  });
}

export function formatIssuesByPr({ nodes, pageInfo }: Connection<PrMatch>) {
  if (!nodes.length) return "No visible attachments for this PR URL on this page.";
  const rows = nodes.map(({ attachmentId, issue }) => ({
    attachmentId,
    issueId: issue.id,
    identifier: issue.identifier,
    state: singleLine(issue.state.name),
    title: singleLine(issue.title),
  }));
  const table = renderTable(rows, ["attachmentId", "issueId", "identifier", "state", "title"]);
  return pageInfo.hasNextPage
    ? `${table}\nMore attachments available (--after ${singleLine(pageInfo.endCursor ?? "")})`
    : table;
}

async function collectReplies(
  id: string,
  limit: number,
  initial: string | undefined,
  auth: Awaited<ReturnType<typeof credentialOptions>>,
  embedded?: { issueId: string; children: Connection<ThreadComment> },
) {
  let issueId = embedded?.issueId;
  return collect<ThreadComment>(limit, initial, 50, async (after, first) => {
    let children = after === null ? embedded?.children : undefined;
    if (!children) {
      const { comment } = await executeGraphql<{
        comment: (ThreadTarget & { children: Connection<ThreadComment> }) | null;
      }>(THREAD_REPLIES_QUERY, { id, after, first }, auth);
      issueId ??= comment?.issueId ?? undefined;
      if (!comment || !issueId?.trim())
        throw new ConfigError("Expected a root comment on an issue.");
      checkRoot(comment, id, issueId);
      children = comment.children;
    }
    if (
      children.nodes.some(
        (reply) => reply.parentId !== id || reply.issueId !== issueId || reply.id === id,
      )
    )
      throw new ConfigError("Reply does not belong to this issue thread.");
    return children;
  });
}

export async function listReplies(id: string, options: Options = {}) {
  const limit = bounded(options.limit);
  return collectReplies(id, limit, options.after, await credentialOptions(options.debug));
}

export async function listThreads(ref: string, options: Options & { replyLimit?: number } = {}) {
  const limit = bounded(options.limit);
  const replies = bounded(options.replyLimit);
  const { id, identifier } = await getIssue(ref, options);
  const auth = await credentialOptions(options.debug);
  const roots = await collect<ThreadRoot>(limit, options.after, 20, async (after, first) => {
    const { issue } = await executeGraphql<{
      issue: { id: string; comments: Connection<ThreadRoot> } | null;
    }>(ISSUE_THREADS_QUERY, { id, after, first, replyFirst: Math.min(10, replies) }, auth);
    if (issue?.id !== id) throw new ConfigError("Issue unavailable while reading threads.");
    return issue.comments;
  });
  const threads = [];
  for (const { children, ...root } of roots.nodes) {
    checkRoot(root, root.id, id);
    const page = await collectReplies(root.id, replies, undefined, auth, { issueId: id, children });
    threads.push({
      ...root,
      replies: page.nodes,
      hasMoreReplies: page.pageInfo.hasNextPage,
      repliesPageInfo: page.pageInfo,
    });
  }
  return {
    issue: { id, identifier },
    threads,
    hasMore: roots.pageInfo.hasNextPage,
    pageInfo: roots.pageInfo,
  };
}

function singleLine(value: string) {
  return value.replace(/[\p{Cc}\s]+/gu, " ");
}

function line(c: ThreadComment) {
  return singleLine(
    `${c.id} ${c.createdAt} ${c.user?.name ?? ""} ${singleLine(c.body ?? "").slice(0, 120)}`,
  );
}

export function formatReplies(data: Awaited<ReturnType<typeof listReplies>>) {
  return (
    [
      ...data.nodes.map(line),
      ...(data.pageInfo.hasNextPage
        ? [`More replies available (--after ${singleLine(data.pageInfo.endCursor ?? "")})`]
        : []),
    ].join("\n") || "(no replies)"
  );
}

export function formatThreads(data: Awaited<ReturnType<typeof listThreads>>) {
  return [
    `${data.issue.identifier} threads`,
    ...data.threads.flatMap((root) => [
      `[${root.resolvedAt ? "resolved" : "open"}] ${line(root)}`,
      ...root.replies.map((r) => "  ↳ " + line(r)),
      ...(root.hasMoreReplies
        ? [
            `  More replies available (issue replies ${root.id} --after ${singleLine(root.repliesPageInfo.endCursor ?? "")})`,
          ]
        : []),
    ]),
    ...(data.hasMore
      ? [`More threads available (--after ${singleLine(data.pageInfo.endCursor ?? "")})`]
      : []),
  ].join("\n");
}

export async function listHistory(ref: string, options: Options = {}) {
  const limit = bounded(options.limit);
  const { id, identifier } = await getIssue(ref, options);
  const auth = await credentialOptions(options.debug);
  const page = await collect<HistoryEntry>(limit, options.after, 50, async (after, first) => {
    const { issue } = await executeGraphql<{
      issue: { id: string; history: Connection<HistoryEntry> } | null;
    }>(ISSUE_HISTORY_QUERY, { id, after, first }, auth);
    if (issue?.id !== id) throw new ConfigError("Issue unavailable while reading history.");
    return issue.history;
  });
  return {
    issue: { id, identifier },
    history: page.nodes,
    hasMore: page.pageInfo.hasNextPage,
    pageInfo: page.pageInfo,
  };
}

function changes(h: HistoryEntry) {
  const parts: string[] = [];
  function change(label: string, from?: string | number | null, to?: string | number | null) {
    if (from != null || to != null) parts.push(`${label} ${from ?? "none"} → ${to ?? "none"}`);
  }
  change("state", h.fromState?.name, h.toState?.name);
  change("assignee", h.fromAssignee?.name, h.toAssignee?.name);
  change("project", h.fromProject?.name, h.toProject?.name);
  const cycle = (c: HistoryEntry["fromCycle"]) => c?.name || c?.number;
  change("cycle", cycle(h.fromCycle), cycle(h.toCycle));
  change("team", h.fromTeam?.key, h.toTeam?.key);
  change("estimate", h.fromEstimate, h.toEstimate);
  change("milestone", h.fromProjectMilestone?.name, h.toProjectMilestone?.name);
  change("title", h.fromTitle, h.toTitle);
  change("parent", h.fromParent?.identifier, h.toParent?.identifier);
  change("priority", h.fromPriority, h.toPriority);
  change("due", h.fromDueDate, h.toDueDate);
  for (const label of h.addedLabels ?? []) parts.push("+" + label.name);
  for (const label of h.removedLabels ?? []) parts.push("-" + label.name);
  if (h.updatedDescription) parts.push("description updated");
  if (h.archived != null) parts.push(h.archived ? "archived" : "unarchived");
  if (h.trashed != null) parts.push(h.trashed ? "trashed" : "restored");
  return parts.join(", ") || "other change";
}

export function formatHistory(data: Awaited<ReturnType<typeof listHistory>>) {
  const rows = data.history.map((h) => ({
    created: h.createdAt,
    actor: singleLine(h.actor?.name ?? ""),
    changes: singleLine(changes(h)),
  }));
  return `${data.issue.identifier} history${data.hasMore ? ` (more available) --after ${singleLine(data.pageInfo.endCursor ?? "")}` : ""}\n${renderTable(rows, ["created", "actor", "changes"])}`;
}
