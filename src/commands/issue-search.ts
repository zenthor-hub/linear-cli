import { z } from "zod";

import { ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import {
  ISSUE_DEPENDENCY_PAGE_QUERY,
  ISSUES_QUERY,
  SEARCH_ISSUES_QUERY,
  type DependencyConnection,
  type DependencyFields,
  type DependencyIssue,
  type IssuesResult,
  type IssueSummary,
  type SearchIssuesResult,
  type Team,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { resolveCycle } from "./cycles.ts";
import type { IssueSearchOptions } from "./issues.ts";
import { resolveLabels } from "./labels.ts";
import { parsePriority } from "./shared.ts";

export interface IssueSearchFilters {
  priority?: string;
  label?: string[];
  cycle?: string;
  parent?: string;
  stateType?: string[];
  dueFrom?: string;
  dueBefore?: string;
  updatedSince?: string;
  updatedBefore?: string;
  blocked?: boolean;
  unblocked?: boolean;
  blocking?: boolean;
  includeDependencies?: boolean;
  after?: string;
}

const MAX_PAGES = 1000;
const STATE_TYPES = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
  "duplicate",
];

function bound(value: string, flag: string, timestamp: boolean): string {
  if (z.iso.date().safeParse(value).success) {
    return timestamp ? new Date(value).toISOString() : value;
  }
  if (
    timestamp &&
    z.iso.datetime({ offset: true }).safeParse(value).success &&
    Number.isFinite(Date.parse(value))
  ) {
    return new Date(value).toISOString();
  }
  throw new ConfigError(
    `${flag} requires YYYY-MM-DD${timestamp ? " or an ISO timestamp with timezone" : ""}.`,
  );
}

function dateRange(lower: string | undefined, upper: string | undefined, field: "due" | "updated") {
  const timestamp = field === "updated";
  const start = timestamp ? "--updated-since" : "--due-from";
  const end = `--${field}-before`;
  const gte = lower === undefined ? undefined : bound(lower, start, timestamp);
  const lt = upper === undefined ? undefined : bound(upper, end, timestamp);
  if (gte && lt && gte >= lt) throw new ConfigError(`${start} must be earlier than ${end}.`);
  return { gte, lt };
}

export function searchFilters(options: IssueSearchOptions): Record<string, unknown> {
  const filter: Record<string, unknown> = {};
  if (options.blocked && options.unblocked) {
    throw new ConfigError("Use either --blocked or --unblocked.");
  }
  if (options.stateType?.length) {
    if (options.state !== undefined) throw new ConfigError("Use either --state or --state-type.");
    const types = options.stateType.map((type) => type.trim().toLowerCase());
    if (types.some((type) => !STATE_TYPES.includes(type))) {
      throw new ConfigError(`--state-type must be one of ${STATE_TYPES.join(", ")}.`);
    }
    filter.state = { type: { in: types } };
  }
  if (options.priority !== undefined) filter.priority = { eq: parsePriority(options.priority) };
  if (options.dueFrom !== undefined || options.dueBefore !== undefined) {
    filter.dueDate = dateRange(options.dueFrom, options.dueBefore, "due");
  }
  if (options.updatedSince !== undefined || options.updatedBefore !== undefined) {
    filter.updatedAt = dateRange(options.updatedSince, options.updatedBefore, "updated");
  }
  // Existence narrows positive searches. A closed blocker can still have a relation,
  // so --unblocked must also consider issues with incoming links.
  if (options.blocked) filter.hasBlockedByRelations = { eq: true };
  if (options.blocking) filter.hasBlockingRelations = { eq: true };
  return filter;
}

export async function resolveSearchFilters(
  options: IssueSearchOptions,
  team: Team | undefined,
  filter: Record<string, unknown>,
) {
  if (options.cycle !== undefined) {
    if (options.cycle.toLowerCase() === "none") {
      filter.cycle = { null: true };
    } else {
      if (!team) throw new ConfigError("--cycle requires --team unless searching for none.");
      const cycle = await resolveCycle(options.cycle, team, options);
      filter.cycle = { id: { eq: cycle.id } };
    }
  }
  const labels = await resolveLabels(options.label, team, options);
  if (labels) {
    filter.and = labels.map(({ id }) => ({ labels: { some: { id: { eq: id } } } }));
  }
}

export interface IssueSearchHit extends IssueSummary {
  dependencies?: { blockedBy: DependencyIssue[]; blocks: DependencyIssue[] };
}

function nextCursor(pageInfo: Connection<unknown>["pageInfo"], previous: string | null) {
  if (pageInfo.hasNextPage && (!pageInfo.endCursor || pageInfo.endCursor === previous)) {
    throw new ConfigError(
      "Linear returned an invalid pagination cursor. Search results are incomplete.",
    );
  }
  return pageInfo.endCursor;
}

async function openDependencies(
  id: string,
  initial: DependencyConnection | undefined,
  direction: keyof DependencyFields,
  creds: ExecuteOptions,
): Promise<DependencyIssue[]> {
  const peers: DependencyIssue[] = [];
  let connection = initial;
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (!connection) throw new ConfigError(`Missing ${direction} for issue ${id}.`);
    for (const { type, peer } of connection.nodes) {
      if (
        type === "blocks" &&
        !peer.archivedAt &&
        !["completed", "canceled", "duplicate"].includes(peer.state.type)
      ) {
        peers.push(peer);
      }
    }
    if (!connection.pageInfo.hasNextPage) return peers;
    if (page + 1 === MAX_PAGES) break;
    after = nextCursor(connection.pageInfo, after);
    const data = await executeGraphql<{ issue: DependencyFields | null }>(
      ISSUE_DEPENDENCY_PAGE_QUERY,
      { id, after, incoming: direction === "inverseRelations" },
      creds,
    );
    connection = data.issue?.[direction];
  }
  throw new ConfigError(`Dependency pagination limit reached for issue ${id}.`);
}

export async function fetchIssueSearch(
  options: IssueSearchOptions,
  variables: Record<string, unknown>,
  limit: number,
  creds: ExecuteOptions,
): Promise<Connection<IssueSearchHit>> {
  const incoming = Boolean(options.includeDependencies || options.blocked || options.unblocked);
  const outgoing = Boolean(options.includeDependencies || options.blocking);
  const nodes: IssueSearchHit[] = [];
  let after = options.after ?? null;
  for (let page = 0; page < MAX_PAGES; page++) {
    // Limit the request itself so its endCursor never skips an unreturned match.
    const first = Math.min(incoming || outgoing ? 10 : 50, limit - nodes.length);
    const args = { ...variables, incoming, outgoing, after, first };
    const connection = variables.term
      ? (await executeGraphql<SearchIssuesResult>(SEARCH_ISSUES_QUERY, args, creds)).searchIssues
      : (await executeGraphql<IssuesResult>(ISSUES_QUERY, args, creds)).issues;
    for (const candidate of connection.nodes) {
      const { inverseRelations, relations, ...issue } = candidate;
      const blockedBy = incoming
        ? await openDependencies(issue.id, inverseRelations, "inverseRelations", creds)
        : [];
      if ((options.blocked && !blockedBy.length) || (options.unblocked && blockedBy.length))
        continue;
      const blocks = outgoing
        ? await openDependencies(issue.id, relations, "relations", creds)
        : [];
      if (options.blocking && !blocks.length) continue;
      nodes.push(
        options.includeDependencies ? { ...issue, dependencies: { blockedBy, blocks } } : issue,
      );
      if (nodes.length === limit) break;
    }
    after = nextCursor(connection.pageInfo, after);
    if (!connection.pageInfo.hasNextPage || nodes.length === limit) {
      return { nodes, pageInfo: connection.pageInfo };
    }
  }
  throw new ConfigError("Issue search hit the pagination limit. Narrow the search filters.");
}
