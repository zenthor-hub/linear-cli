import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  ISSUE_THREADS_QUERY,
  THREAD_REPLIES_QUERY,
  ISSUE_HISTORY_QUERY,
  type ThreadRoot,
  type ThreadComment,
  type HistoryEntry,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { renderTable } from "../output/format.ts";
import { checkRoot } from "./issue-threads.ts";
import { getIssue, parsePositiveLimit } from "./issues.ts";
import { credentialOptions } from "./shared.ts";

type Options = { limit?: number; debug?: boolean };

async function collect<T>(limit: number, page: (after: string | null) => Promise<Connection<T>>) {
  const nodes: T[] = [];
  const seen = new Set<string>();
  let after: string | null = null;
  for (let i = 0; i < 100; i++) {
    const result = await page(after);
    nodes.push(...result.nodes);
    const { hasNextPage, endCursor } = result.pageInfo;
    if (!hasNextPage || nodes.length >= limit)
      return { nodes: nodes.slice(0, limit), hasMore: hasNextPage || nodes.length > limit };
    if (!endCursor || seen.has(endCursor)) throw new ConfigError("Invalid pagination cursor.");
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

export async function listThreads(ref: string, options: Options & { replyLimit?: number } = {}) {
  const limit = bounded(options.limit);
  const replies = bounded(options.replyLimit);
  const { id, identifier } = await getIssue(ref, options);
  const auth = await credentialOptions(options.debug);
  const roots = await collect<ThreadRoot>(limit, async (after) => {
    const { issue } = await executeGraphql<{
      issue: { id: string; comments: Connection<ThreadRoot> } | null;
    }>(ISSUE_THREADS_QUERY, { id, after }, auth);
    if (issue?.id !== id) throw new ConfigError("Issue unavailable while reading threads.");
    return issue.comments;
  });
  const threads = [];
  for (const { children, ...root } of roots.nodes) {
    checkRoot(root, root.id, id);
    const page = await collect<ThreadComment>(replies, async (after) => {
      if (after === null) return children;
      const { comment } = await executeGraphql<{ comment: ThreadRoot }>(
        THREAD_REPLIES_QUERY,
        { id: root.id, after },
        auth,
      );
      checkRoot(comment, root.id, id);
      return comment.children;
    });
    if (page.nodes.some((reply) => reply.parentId !== root.id || reply.issueId !== id))
      throw new ConfigError("Reply does not belong to this issue thread.");
    threads.push({ ...root, replies: page.nodes, hasMoreReplies: page.hasMore });
  }
  return { issue: { id, identifier }, threads, hasMore: roots.hasMore };
}

export function formatThreads(data: Awaited<ReturnType<typeof listThreads>>) {
  const line = (c: ThreadComment) =>
    `${c.id} ${c.createdAt} ${c.user?.name ?? ""} ${c.body?.replace(/\s+/g, " ").slice(0, 120) ?? ""}`;
  return [
    `${data.issue.identifier} threads`,
    ...data.threads.flatMap((root) => [
      `[${root.resolvedAt ? "resolved" : "open"}] ${line(root)}`,
      ...root.replies.map((r) => "  ↳ " + line(r)),
      ...(root.hasMoreReplies ? ["  More replies available"] : []),
    ]),
    ...(data.hasMore ? ["More threads available"] : []),
  ].join("\n");
}

export async function listHistory(ref: string, options: Options = {}) {
  const limit = bounded(options.limit);
  const { id, identifier } = await getIssue(ref, options);
  const auth = await credentialOptions(options.debug);
  const page = await collect<HistoryEntry>(limit, async (after) => {
    const { issue } = await executeGraphql<{
      issue: { id: string; history: Connection<HistoryEntry> } | null;
    }>(ISSUE_HISTORY_QUERY, { id, after }, auth);
    if (issue?.id !== id) throw new ConfigError("Issue unavailable while reading history.");
    return issue.history;
  });
  return { issue: { id, identifier }, history: page.nodes, hasMore: page.hasMore };
}

function changes(h: HistoryEntry) {
  const parts: string[] = [];
  function change(label: string, from?: string | number | null, to?: string | number | null) {
    if (from != null || to != null) parts.push(`${label} ${from ?? "none"} → ${to ?? "none"}`);
  }
  change("state", h.fromState?.name, h.toState?.name);
  change("assignee", h.fromAssignee?.name, h.toAssignee?.name);
  change("project", h.fromProject?.name, h.toProject?.name);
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
    actor: h.actor?.name ?? "",
    changes: changes(h),
  }));
  return `${data.issue.identifier} history${data.hasMore ? " (more available)" : ""}\n${renderTable(rows, ["created", "actor", "changes"])}`;
}
