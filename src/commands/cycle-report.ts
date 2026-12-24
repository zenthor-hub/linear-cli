import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  CYCLE_GET_QUERY,
  CYCLE_REPORT_QUERY,
  CYCLE_UNFINISHED_QUERY,
  type Cycle,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { renderTable } from "../output/format.ts";
import { resolveCycle } from "./cycles.ts";
import { parsePositiveLimit } from "./issues.ts";
import { credentialOptions } from "./shared.ts";
import { resolveTeam } from "./teams.ts";

interface Options {
  team: string;
  debug?: boolean;
}

interface CycleDetails extends Cycle {
  description: string | null;
  progress: number;
}

interface CycleReport extends CycleDetails {
  scopeHistory: number[];
  completedScopeHistory: number[];
  inProgressScopeHistory: number[];
  issueCountHistory: number[];
  completedIssueCountHistory: number[];
}

interface CurrentIssue {
  id: string;
  identifier: string;
  title: string;
  url: string;
  archivedAt: string | null;
  state: { id: string; name: string; type: string };
  cycle: { id: string; number: number } | null;
}

type Identity = { id: string; team: { id: string }; completedAt: string | null };

async function scopedCycle(ref: string, options: Options) {
  const team = await resolveTeam(options.team, options);
  const credentials = await credentialOptions(options.debug);
  const cycle = await resolveCycle(ref, team, { credentials });
  if (!cycle.id || cycle.team.id !== team.id)
    throw new ConfigError("Cycle does not belong to the requested team.");

  async function read<T extends Identity>(query: string, variables: Record<string, unknown> = {}) {
    const data = await executeGraphql<{ cycle: T | null }>(
      query,
      { ...variables, id: cycle.id },
      credentials,
    );
    if (!data.cycle || data.cycle.id !== cycle.id || data.cycle.team.id !== team.id) {
      throw new ConfigError("Cycle or team changed during lookup.");
    }
    return data.cycle;
  }
  return { cycle, read };
}

export async function getCycle(ref: string, options: Options) {
  const { read } = await scopedCycle(ref, options);
  return read<CycleDetails>(CYCLE_GET_QUERY);
}

export async function reportCycle(ref: string, options: Options) {
  const { read } = await scopedCycle(ref, options);
  return read<CycleReport>(CYCLE_REPORT_QUERY);
}

export async function unfinishedIssues(
  ref: string,
  options: Options & { limit?: number; after?: string },
) {
  const limit = parsePositiveLimit(options.limit) ?? 50;
  if (options.after !== undefined && !options.after.trim())
    throw new ConfigError("--after must be a non-empty cursor.");
  const { cycle, read } = await scopedCycle(ref, options);
  if (!cycle.completedAt)
    throw new ConfigError("Unfinished-at-close issues require a closed cycle.");

  const nodes: CurrentIssue[] = [];
  let after = options.after ?? null;
  const seen = new Set(after ? [after] : []);
  for (let page = 0; page < 1000; page++) {
    const first = Math.min(50, limit - nodes.length);
    const result = await read<Identity & { uncompletedIssuesUponClose: Connection<CurrentIssue> }>(
      CYCLE_UNFINISHED_QUERY,
      { first, after },
    );
    if (result.completedAt !== cycle.completedAt)
      throw new ConfigError("Cycle closure changed during pagination.");
    const connection = result.uncompletedIssuesUponClose;
    const { pageInfo } = connection;
    if (connection.nodes.length > first || typeof pageInfo.hasNextPage !== "boolean")
      throw new ConfigError("Invalid unfinished issue page.");
    const cursor = pageInfo.endCursor;
    if (pageInfo.hasNextPage && (!cursor?.trim() || seen.has(cursor)))
      throw new ConfigError("Missing or repeated unfinished issue cursor.");
    nodes.push(...connection.nodes);
    if (!pageInfo.hasNextPage || nodes.length === limit) return { nodes, pageInfo, cycle };
    after = cursor;
    if (cursor) seen.add(cursor);
  }
  throw new ConfigError("Unfinished issue pagination limit reached.");
}

export function formatCycle(c: CycleDetails) {
  return [
    `${c.team.key} cycle ${c.number} ${c.name ?? ""} (${c.id})`,
    `${c.startsAt} to ${c.endsAt} | ${c.completedAt ? "Closed " + c.completedAt : "Not closed"}`,
    `Current weighted progress (Linear): ${(c.progress * 100).toFixed(1)}%`,
    c.description,
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatCycleReport(c: CycleReport) {
  const length = Math.max(
    c.scopeHistory.length,
    c.completedScopeHistory.length,
    c.inProgressScopeHistory.length,
    c.issueCountHistory.length,
    c.completedIssueCountHistory.length,
  );
  const rows = Array.from({ length }, (_, i) => ({
    index: i,
    points: c.scopeHistory[i] ?? "-",
    completedPoints: c.completedScopeHistory[i] ?? "-",
    inProgressPoints: c.inProgressScopeHistory[i] ?? "-",
    issues: c.issueCountHistory[i] ?? "-",
    completedIssues: c.completedIssueCountHistory[i] ?? "-",
  }));
  return (
    formatCycle(c) +
    "\nDaily history (- = unavailable)\n" +
    renderTable(rows, [
      "index",
      "points",
      "completedPoints",
      "inProgressPoints",
      "issues",
      "completedIssues",
    ])
  );
}

export function formatUnfinished({
  cycle,
  nodes,
  pageInfo,
}: Awaited<ReturnType<typeof unfinishedIssues>>) {
  const rows = nodes.map((issue) => ({
    issue: issue.identifier,
    state: issue.state.name,
    cycle: issue.cycle?.number ?? "-",
    title: issue.title,
  }));
  const more = pageInfo.hasNextPage ? `\nContinue with --after ${pageInfo.endCursor}` : "";
  return `${cycle.team.key} cycle ${cycle.number} unfinished at close (${cycle.completedAt}). Current issue details:\n${renderTable(rows, ["issue", "state", "cycle", "title"])}${more}`;
}
