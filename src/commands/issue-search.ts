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
  type IssueSearchConnection,
  type IssueSummary,
  type SearchIssuesResult,
  type Team,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { resolveCycle } from "./cycles.ts";
import type { IssueSearchOptions } from "./issues.ts";
import { resolveLabels } from "./labels.ts";
import { checkCursor, pageCursor } from "./manual-pagination.ts";
import { parsePriority } from "./shared.ts";

export interface IssueSearchFilters {
  hasDelegate?: boolean;
  noDelegate?: boolean;
  delegateId?: string;
  slaStatus?: string[];
  snoozed?: boolean;
  notSnoozed?: boolean;
  priority?: string;
  label?: string[];
  cycle?: string;
  parent?: string;
  stateType?: string[];
  dueFrom?: string;
  dueBefore?: string;
  creator?: string;
  createdSince?: string;
  createdBefore?: string;
  completedSince?: string;
  completedBefore?: string;
  updatedSince?: string;
  updatedBefore?: string;
  blocked?: boolean;
  unblocked?: boolean;
  blocking?: boolean;
  includeDependencies?: boolean;
  after?: string;
}

const MAX_PAGES = 1000;
const SLA_STATUSES = ["Breached", "Completed", "Failed", "HighRisk", "LowRisk", "MediumRisk"];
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

function dateRange(
  lower: string | undefined,
  upper: string | undefined,
  field: "due" | "updated" | "created" | "completed",
) {
  const timestamp = field !== "due";
  const start = timestamp ? `--${field}-since` : "--due-from";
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
  if (
    [options.hasDelegate, options.noDelegate, options.delegateId !== undefined].filter(Boolean)
      .length > 1
  ) {
    throw new ConfigError("Choose only one of --has-delegate, --no-delegate or --delegate-id.");
  }
  if (options.delegateId !== undefined) {
    const id = options.delegateId.trim();
    if (!z.guid().safeParse(id).success) throw new ConfigError("--delegate-id requires a UUID.");
    filter.delegate = { id: { eq: id } };
  } else if (options.hasDelegate || options.noDelegate) {
    filter.delegate = { null: Boolean(options.noDelegate) };
  }
  if (options.slaStatus?.length) {
    const statuses = options.slaStatus.map((value) => {
      const key = value
        .trim()
        .toLowerCase()
        .replace(/^(low|medium|high)-risk$/, "$1risk");
      const status = SLA_STATUSES.find((candidate) => candidate.toLowerCase() === key);
      if (!status) throw new ConfigError(`--sla-status must be one of ${SLA_STATUSES.join(", ")}.`);
      return status;
    });
    filter.slaStatus = { in: statuses };
  }
  if (options.snoozed && options.notSnoozed) {
    throw new ConfigError("Use either --snoozed or --not-snoozed.");
  }
  if (options.snoozed || options.notSnoozed) {
    const cutoff = new Date().toISOString();
    if (options.snoozed) filter.snoozedUntilAt = { gt: cutoff };
    else filter.or = [{ snoozedUntilAt: { null: true } }, { snoozedUntilAt: { lte: cutoff } }];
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
  for (const field of ["created", "updated", "completed"] as const) {
    const since = options[`${field}Since`];
    const before = options[`${field}Before`];
    if (since !== undefined || before !== undefined) {
      filter[`${field}At`] = dateRange(since, before, field);
    }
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

async function openDependencies(
  id: string,
  initial: DependencyConnection | undefined,
  direction: keyof DependencyFields,
  creds: ExecuteOptions,
): Promise<DependencyIssue[]> {
  const peers: DependencyIssue[] = [];
  let connection = initial;
  const seen = new Set<string | null>();
  for (let page = 0; page < MAX_PAGES; page++) {
    if (!connection) throw new ConfigError(`Missing ${direction} for issue ${id}.`);
    const after = pageCursor(connection, page === 0 ? 10 : 50, seen);
    for (const { type, peer } of connection.nodes) {
      if (
        type === "blocks" &&
        !peer.archivedAt &&
        !["completed", "canceled", "duplicate"].includes(peer.state.type)
      ) {
        peers.push(peer);
      }
    }
    if (after === null) return peers;
    if (page + 1 === MAX_PAGES) break;
    const data = await executeGraphql<{ issue: DependencyFields | null }>(
      ISSUE_DEPENDENCY_PAGE_QUERY,
      { id, after, incoming: direction === "inverseRelations" },
      creds,
    );
    connection = data.issue?.[direction];
  }
  throw new ConfigError(`Dependency pagination limit reached for issue ${id}.`);
}

function matchCursor(
  connection: IssueSearchConnection,
  index: number,
  seen: ReadonlySet<string | null>,
) {
  const { edges } = connection;
  if (!Array.isArray(edges) || edges.length !== connection.nodes.length) {
    throw new ConfigError("Missing issue pagination cursor.");
  }
  const endCursor = checkCursor(edges[index]?.cursor, seen);
  if (
    endCursor === connection.pageInfo.endCursor ||
    edges.some((edge, i) => i !== index && edge?.cursor === endCursor)
  ) {
    throw new ConfigError("Ambiguous issue pagination cursor.");
  }
  return endCursor;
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
  const filtering = options.blocked || options.unblocked || options.blocking;
  let after = options.after ?? null;
  if (after !== null && !after.trim()) throw new ConfigError("--after cannot be empty.");
  const seen = new Set([after]);
  for (let page = 1; ; page++) {
    // Scan several candidates even for a single remaining match. Keep the nested
    // selections within the complexity budget even if directives are counted.
    const first = filtering ? 10 : Math.min(incoming || outgoing ? 10 : 35, limit - nodes.length);
    const args = { ...variables, incoming, outgoing, after, first };
    const connection = variables.term
      ? (await executeGraphql<SearchIssuesResult>(SEARCH_ISSUES_QUERY, args, creds)).searchIssues
      : (await executeGraphql<{ issues: IssueSearchConnection }>(ISSUES_QUERY, args, creds)).issues;
    after = pageCursor(connection, first, seen);
    for (const [index, candidate] of connection.nodes.entries()) {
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
      if (nodes.length === limit) {
        if (index + 1 === connection.nodes.length) break;
        // The page cursor would skip the remaining candidates.
        const endCursor = matchCursor(connection, index, seen);
        return { nodes, pageInfo: { hasNextPage: true, endCursor } };
      }
    }
    if (!connection.pageInfo.hasNextPage || nodes.length === limit || page === MAX_PAGES) {
      return { nodes, pageInfo: connection.pageInfo };
    }
  }
}
