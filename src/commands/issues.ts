import { readFile } from "node:fs/promises";

import { ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import {
  COMMENT_CREATE,
  ISSUE_ARCHIVE,
  ISSUE_BY_ID_QUERY,
  ISSUE_BY_IDENTIFIER_QUERY,
  ISSUE_COMMENTS_QUERY,
  ISSUE_CREATE,
  ISSUE_INCOMING_RELATIONS_QUERY,
  ISSUE_LABEL_PAGE_QUERY,
  ISSUE_OUTGOING_RELATIONS_QUERY,
  ISSUE_RELATION_CREATE,
  ISSUE_RELATION_DELETE,
  ISSUE_UNARCHIVE,
  ISSUE_UPDATE,
  WORKFLOW_STATES_QUERY,
  type CommentCreateResult,
  type Cycle,
  type IssueArchiveResult,
  type IssueByIdResult,
  type IssueComment,
  type IssueCommentsResult,
  type IssueCreateResult,
  type IssueIncomingRelationsResult,
  type IssueLabel,
  type IssueOutgoingRelationsResult,
  type IssueRelation,
  type IssueRelationCreateResult,
  type IssueRelationDeleteResult,
  type IssueSummary,
  type IssueUnarchiveResult,
  type IssueUpdateResult,
  type IssuesResult,
  type ProjectReference,
  type Team,
  type User,
  type WorkflowState,
  type WorkflowStatesResult,
} from "../graphql/documents.ts";
import { fetchAllNodes, fetchNodes } from "../graphql/paginate.ts";
import { resolveCycle } from "./cycles.ts";
import { checkEstimates, estimateSettings } from "./estimates.ts";
import {
  fetchIssueSearch,
  resolveSearchFilters,
  searchFilters,
  type IssueSearchFilters,
  type IssueSearchHit,
} from "./issue-search.ts";
import { getThreadRoot } from "./issue-threads.ts";
import { resolveLabels } from "./labels.ts";
import { resolveMilestone } from "./milestones.ts";
import { resolveProject, resolveProjectReference } from "./projects.ts";
import { credentialOptions, parsePriority, singleMatch } from "./shared.ts";
import { resolveTeam } from "./teams.ts";
import { resolveUser } from "./users.ts";

/** Re-export canonical team resolver for callers that historically imported from issues. */
export { resolveTeam };

export interface IssueCommandOptions {
  debug?: boolean;
  /** When true, identifier lookups include archived issues (needed for unarchive). */
  includeArchived?: boolean;
}

interface TeamRef {
  id: string;
  key: string;
  name: string;
}

export interface IssueMutationData {
  applied: boolean;
  issue: IssueSummary;
  input: Record<string, unknown>;
  plannedChanges: Record<string, { from: unknown; to: unknown }>;
  result?: IssueSummary;
}

export interface IssueCreateData {
  applied: boolean;
  input: Record<string, unknown>;
  result?: IssueSummary;
}

export interface IssueCommentData {
  applied: boolean;
  issue: IssueSummary;
  input: Record<string, unknown>;
  comment?: CommentCreateResult["commentCreate"]["comment"];
}

export interface IssueArchiveData {
  applied: boolean;
  issue: IssueSummary;
  trash: boolean;
  result?: { id: string; identifier: string; title: string; url: string } | null;
}

export interface IssueUnarchiveData {
  applied: boolean;
  issue: IssueSummary;
  result?: { id: string; identifier: string; title: string; url: string } | null;
}

export interface IssueUpdateOptions extends IssueCommandOptions {
  title?: string;
  description?: string;
  descriptionFile?: string;
  state?: string;
  assignee?: string;
  priority?: string;
  parent?: string;
  project?: string;
  milestone?: string;
  cycle?: string;
  dueDate?: string;
  estimate?: string;
  team?: string;
  label?: string[];
  addLabel?: string[];
  removeLabel?: string[];
  apply?: boolean;
}

export interface IssueCreateOptions extends IssueCommandOptions {
  team: string;
  title: string;
  description?: string;
  descriptionFile?: string;
  state?: string;
  assignee?: string;
  priority?: string;
  project?: string;
  milestone?: string;
  cycle?: string;
  dueDate?: string;
  estimate?: string;
  parent?: string;
  label?: string[];
  apply?: boolean;
}

export type { IssueSearchFilters };

export interface IssueSearchOptions extends IssueCommandOptions, IssueSearchFilters {
  team?: string;
  state?: string;
  assignee?: string;
  project?: string;
  milestone?: string;
  query?: string;
  includeArchived?: boolean;
  includeComments?: boolean;
  limit?: number;
}

export const DEFAULT_ISSUE_SEARCH_LIMIT = 50;
export const ISSUE_RELATION_TYPES = ["blocks", "duplicate", "related", "similar"] as const;
export type IssueRelationType = (typeof ISSUE_RELATION_TYPES)[number];

export const ISSUE_IDENTIFIER = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/;
const DUE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function readOptionalText(
  inline: string | undefined,
  file: string | undefined,
  field: string,
): Promise<string | undefined> {
  if (inline !== undefined && file !== undefined) {
    throw new ConfigError(`Use either --${field} or --${field}-file, not both.`);
  }
  if (file === undefined) return inline;
  return readFile(file, "utf8").catch(() => {
    throw new ConfigError(`Could not read ${field} file: ${file}`);
  });
}

export function parseDueDate(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (["none", "null", "clear"].includes(normalized)) return null;
  if (!DUE_DATE_RE.test(value.trim())) {
    throw new ConfigError("Due date must be YYYY-MM-DD, or none to clear.");
  }
  return value.trim();
}

export function parseEstimate(value: string | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (["none", "null", "clear"].includes(normalized)) return null;
  const estimate = Number(normalized);
  if (!/^\d+$/.test(normalized) || estimate > 64)
    throw new ConfigError("Estimate must be an integer from 0 to 64, or none to clear.");
  return estimate;
}

/** Shared by issue/project/cycle list commands. */
export function parsePositiveLimit(
  value: number | undefined,
  fallback?: number,
): number | undefined {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) {
    throw new ConfigError("--limit must be a positive integer.");
  }
  return value;
}

function parseLimit(value: number | undefined): number {
  return parsePositiveLimit(value, DEFAULT_ISSUE_SEARCH_LIMIT) ?? DEFAULT_ISSUE_SEARCH_LIMIT;
}

export async function resolveAssignee(
  assignee: string | undefined,
  opts: IssueCommandOptions & { credentials?: ExecuteOptions },
): Promise<User | null | undefined> {
  if (assignee === undefined) return undefined;
  if (["none", "null", "unassigned"].includes(assignee.trim().toLowerCase())) return null;
  const user = await resolveUser(assignee, {
    credentials: opts.credentials,
    debug: opts.debug,
    emptyMessage: `No active user found for assignee: ${assignee}`,
    ambiguousMessage: `Assignee reference is ambiguous: ${assignee}`,
  });
  if (!user?.id) throw new ConfigError("Incomplete assignee response.");
  return user;
}

export async function listStates(options: {
  team?: string;
  debug?: boolean;
}): Promise<WorkflowState[]> {
  const filter = options.team
    ? { team: { key: { eq: (await resolveTeam(options.team, options)).key } } }
    : undefined;
  return fetchAllNodes<WorkflowState, WorkflowStatesResult>(
    WORKFLOW_STATES_QUERY,
    (data) => data.workflowStates,
    await credentialOptions(options.debug),
    { filter },
  );
}

async function resolveState(
  state: string | undefined,
  team: TeamRef,
  opts: IssueCommandOptions,
): Promise<WorkflowState | undefined> {
  if (state === undefined) return undefined;
  const states = await listStates({ team: team.key, debug: opts.debug });
  const normalized = state.toLowerCase();
  const matches = states.filter(
    (candidate) =>
      candidate.id === state ||
      candidate.name.toLowerCase() === normalized ||
      candidate.type.toLowerCase() === normalized,
  );
  return singleMatch(
    matches,
    `No state found for ${team.key}: ${state}`,
    `State reference is ambiguous for ${team.key}: ${state}`,
  );
}

export async function resolveCycleForTeam(
  cycleRef: string | undefined,
  team: Pick<TeamRef, "id" | "key">,
  opts: IssueCommandOptions & { credentials?: ExecuteOptions },
): Promise<Cycle | null | undefined> {
  if (cycleRef === undefined) return undefined;
  if (["none", "null", "clear"].includes(cycleRef.trim().toLowerCase())) return null;
  return resolveCycle(cycleRef, team, opts);
}

export async function getIssue(ref: string, opts: IssueCommandOptions = {}): Promise<IssueSummary> {
  return lookupIssue(ref, opts, false);
}

async function lookupIssue(
  ref: string,
  opts: IssueCommandOptions,
  checkLabels: boolean,
): Promise<IssueSummary> {
  const variables = checkLabels ? { checkLabels } : {};
  const identifier = ISSUE_IDENTIFIER.exec(ref);
  if (identifier) {
    const [, teamKey, issueNumber] = identifier;
    if (teamKey === undefined || issueNumber === undefined) {
      throw new ConfigError(`Invalid issue identifier: ${ref}`);
    }
    const data = await executeGraphql<IssuesResult>(
      ISSUE_BY_IDENTIFIER_QUERY,
      {
        ...variables,
        teamKey: teamKey.toUpperCase(),
        number: Number(issueNumber),
        includeArchived: opts.includeArchived ?? false,
      },
      await credentialOptions(opts.debug),
    );
    return singleMatch(
      data.issues.nodes,
      `No issue found for: ${ref}`,
      `Issue reference is ambiguous: ${ref}`,
    );
  }

  const data = await executeGraphql<IssueByIdResult>(
    ISSUE_BY_ID_QUERY,
    { id: ref, ...variables },
    await credentialOptions(opts.debug),
  );
  if (!data.issue) throw new ConfigError(`No issue found for: ${ref}`);
  return data.issue;
}

async function resolveParentForCreate(
  parentRef: string | undefined,
  opts: IssueCommandOptions,
): Promise<IssueSummary | undefined> {
  if (parentRef === undefined) return undefined;
  if (["none", "null"].includes(parentRef.trim().toLowerCase())) {
    throw new ConfigError("Omit --parent to create a top-level issue.");
  }
  return getIssue(parentRef, opts);
}

async function resolveNullableParent(
  parentRef: string | undefined,
  opts: IssueCommandOptions,
): Promise<IssueSummary | null | undefined> {
  if (parentRef === undefined) return undefined;
  if (["none", "null"].includes(parentRef.trim().toLowerCase())) return null;
  return getIssue(parentRef, opts);
}

function clearMilestone(ref: string) {
  return ref.trim().toLowerCase() === "none";
}

async function resolveProjectForUpdate(
  projectRef: string | undefined,
  team: TeamRef,
  opts: IssueCommandOptions,
): Promise<ProjectReference | null | undefined> {
  if (projectRef === undefined) return undefined;
  if (["none", "null", "clear"].includes(projectRef.trim().toLowerCase())) return null;
  return resolveProject(projectRef, team, opts);
}

export async function searchIssues(options: IssueSearchOptions): Promise<IssueSearchHit[]> {
  return (await searchIssuePage(options)).nodes;
}

export async function searchIssuePage(options: IssueSearchOptions) {
  const limit = parseLimit(options.limit);
  const filter = searchFilters(options);
  let team: Team | undefined;
  if (options.team) {
    team = await resolveTeam(options.team, options);
    filter.team = { key: { eq: team.key } };
  }
  await resolveSearchFilters(options, team, filter);
  const parent = await resolveNullableParent(options.parent, options);
  if (parent !== undefined) filter.parent = parent ? { id: { eq: parent.id } } : { null: true };
  if (options.state) {
    if (!team) throw new ConfigError("--state requires --team so the state name can be resolved.");
    const state = await resolveState(options.state, team, options);
    if (state) filter.state = { id: { eq: state.id } };
  }
  if (options.creator !== undefined) {
    const creator = await resolveUser(options.creator, { debug: options.debug });
    filter.creator = { id: { eq: creator.id } };
  }
  if (options.assignee) {
    const assignee = await resolveAssignee(options.assignee, options);
    if (assignee === null) {
      filter.assignee = { null: true };
    } else if (assignee) {
      filter.assignee = { id: { eq: assignee.id } };
    }
  }
  let projectId: string | undefined;
  if (options.project) {
    const project = team
      ? await resolveProject(options.project, team, {
          debug: options.debug,
          includeArchived: options.includeArchived ?? false,
        })
      : await resolveProjectReference(options.project, {
          debug: options.debug,
          includeArchived: options.includeArchived ?? false,
        });
    projectId = project.id;
    filter.project = { id: { eq: project.id } };
  }
  if (options.milestone !== undefined) {
    if (clearMilestone(options.milestone)) {
      filter.projectMilestone = { null: true };
    } else {
      const milestone = await resolveMilestone(projectId, options.milestone, options);
      filter.projectMilestone = { id: { eq: milestone.id } };
    }
  }

  const creds = await credentialOptions(options.debug);
  const variables: Record<string, unknown> = {
    filter: Object.keys(filter).length ? filter : undefined,
    includeArchived: options.includeArchived ?? false,
  };

  if (options.query?.trim()) {
    variables.term = options.query.trim();
    variables.teamId = team?.id;
    variables.includeComments = options.includeComments ?? false;
  }
  return fetchIssueSearch(options, variables, limit, creds);
}

function plannedChange(from: unknown, to: unknown): { from: unknown; to: unknown } | undefined {
  return Object.is(from, to) ? undefined : { from, to };
}

type PlannedChanges = Record<string, { from: unknown; to: unknown }>;

function applyScalarChange(
  input: Record<string, unknown>,
  plannedChanges: PlannedChanges,
  field: string,
  from: unknown,
  to: unknown,
  inputField: string = field,
): void {
  if (to === undefined) return;
  const change = plannedChange(from, to);
  if (!change) return;
  plannedChanges[field] = change;
  input[inputField] = to;
}

function applyRefChange(
  input: Record<string, unknown>,
  plannedChanges: PlannedChanges,
  field: string,
  inputField: string,
  fromId: string | null,
  toId: string | null,
  fromLabel: unknown,
  toLabel: unknown,
): void {
  const change = plannedChange(fromId, toId);
  if (!change) return;
  plannedChanges[field] = { from: fromLabel, to: toLabel };
  input[inputField] = toId;
}

// Use the full ID list to detect truncated connections and membership changes between pages.
async function completeIssueLabels(issue: IssueSummary, options: IssueCommandOptions) {
  const invalid = new ConfigError(
    "Cannot verify all current issue labels. Retry before replacing labels.",
  );
  const ids = issue.labelIds;
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw invalid;
  const remaining = new Set(ids);
  const cursors = new Set<string>();
  const nodes: IssueSummary["labels"]["nodes"] = [];
  let page = issue.labels;
  for (;;) {
    if (!Array.isArray(page?.nodes) || typeof page.pageInfo?.hasNextPage !== "boolean")
      throw invalid;
    for (const label of page.nodes) {
      if (
        typeof label?.id !== "string" ||
        !label.id.trim() ||
        typeof label.name !== "string" ||
        !label.name.trim() ||
        !remaining.delete(label.id)
      )
        throw invalid;
      nodes.push(label);
    }
    const { hasNextPage, endCursor } = page.pageInfo;
    if (!hasNextPage) {
      if (remaining.size) throw invalid;
      return { nodes, pageInfo: page.pageInfo };
    }
    if (
      !remaining.size ||
      !page.nodes.length ||
      typeof endCursor !== "string" ||
      !endCursor.trim() ||
      cursors.has(endCursor)
    )
      throw invalid;
    cursors.add(endCursor);
    const { issue: next } = await executeGraphql<{
      issue: Pick<IssueSummary, "id" | "labelIds" | "labels"> | null;
    }>(
      ISSUE_LABEL_PAGE_QUERY,
      { id: issue.id, after: endCursor },
      await credentialOptions(options.debug),
    );
    if (
      next?.id !== issue.id ||
      !Array.isArray(next.labelIds) ||
      next.labelIds.length !== ids.length
    )
      throw invalid;
    const current = new Set(next.labelIds);
    if (!ids.every((id) => current.has(id))) throw invalid;
    page = next.labels;
  }
}

function applyLabelChanges(
  input: Record<string, unknown>,
  plannedChanges: PlannedChanges,
  issue: IssueSummary,
  labels: IssueLabel[] | undefined,
  addLabels: IssueLabel[] | undefined,
  removeLabels: IssueLabel[] | undefined,
): void {
  if (labels) {
    const nextLabelIds = labels.map((label) => label.id).sort();
    const currentLabelIds = issue.labels.nodes.map((label) => label.id).sort();
    const change = plannedChange(currentLabelIds.join(","), nextLabelIds.join(","));
    if (change) {
      plannedChanges.labels = {
        from: issue.labels.nodes.map((label) => label.name),
        to: labels.map((label) => label.name),
      };
      input.labelIds = nextLabelIds;
    }
  }
  if (addLabels?.length) {
    plannedChanges.addedLabels = { from: [], to: addLabels.map((label) => label.name) };
    input.addedLabelIds = addLabels.map((label) => label.id);
  }
  if (removeLabels?.length) {
    plannedChanges.removedLabels = { from: removeLabels.map((label) => label.name), to: [] };
    input.removedLabelIds = removeLabels.map((label) => label.id);
  }
}

async function resolveMilestoneForUpdate(
  issue: IssueSummary,
  project: ProjectReference | null | undefined,
  nextTeam: TeamRef,
  options: IssueUpdateOptions,
) {
  if (options.milestone === undefined) {
    // A milestone cannot follow an issue into a different project.
    return project !== undefined && project?.id !== issue.project?.id ? null : undefined;
  }
  if (clearMilestone(options.milestone)) return null;
  const target = project === undefined ? issue.project : project;
  if (target && project === undefined && nextTeam.id !== issue.team.id) {
    await resolveProject(target.id, nextTeam, options);
  }
  return resolveMilestone(target?.id, options.milestone, options);
}

async function resolveUpdateFields(issue: IssueSummary, options: IssueUpdateOptions) {
  const hasReplaceLabels = Boolean(options.label?.length);
  const hasAddLabels = Boolean(options.addLabel?.length);
  const hasRemoveLabels = Boolean(options.removeLabel?.length);
  if (hasReplaceLabels && (hasAddLabels || hasRemoveLabels)) {
    throw new ConfigError("Use either --label (replace) or --add-label/--remove-label, not both.");
  }

  const nextTeam = options.team ? await resolveTeam(options.team, options) : issue.team;
  const fields = {
    description: await readOptionalText(
      options.description,
      options.descriptionFile,
      "description",
    ),
    nextTeam,
    state: await resolveState(options.state, nextTeam, options),
    assignee: await resolveAssignee(options.assignee, options),
    labels: await resolveLabels(options.label, nextTeam, options),
    addLabels: await resolveLabels(options.addLabel, nextTeam, options),
    removeLabels: await resolveLabels(options.removeLabel, nextTeam, options),
    priority: parsePriority(options.priority),
    parent: await resolveNullableParent(options.parent, options),
    project: await resolveProjectForUpdate(options.project, nextTeam, options),
    cycle: await resolveCycleForTeam(options.cycle, nextTeam, options),
    dueDate: parseDueDate(options.dueDate),
    estimate: parseEstimate(options.estimate),
  };
  return {
    ...fields,
    milestone: await resolveMilestoneForUpdate(issue, fields.project, nextTeam, options),
  };
}

function cycleLabel(
  cycle: { name: string | null; number: number } | null | undefined,
): string | null {
  if (!cycle) return null;
  return cycle.name ?? String(cycle.number);
}

function applyTeamAndStateChanges(
  input: Record<string, unknown>,
  plannedChanges: PlannedChanges,
  issue: IssueSummary,
  options: IssueUpdateOptions,
  nextTeam: TeamRef,
  state: WorkflowState | undefined,
): void {
  if (options.team && nextTeam.id !== issue.team.id) {
    plannedChanges.team = { from: issue.team.key, to: nextTeam.key };
    input.teamId = nextTeam.id;
  }
  if (state && state.id !== issue.state.id) {
    plannedChanges.state = { from: issue.state.name, to: state.name };
    input.stateId = state.id;
  }
}

function applyOptionalRefs(
  input: Record<string, unknown>,
  plannedChanges: PlannedChanges,
  issue: IssueSummary,
  parent: IssueSummary | null | undefined,
  project: ProjectReference | null | undefined,
  cycle: Cycle | null | undefined,
): void {
  if (parent !== undefined) {
    applyRefChange(
      input,
      plannedChanges,
      "parent",
      "parentId",
      issue.parent?.id ?? null,
      parent?.id ?? null,
      issue.parent?.identifier ?? null,
      parent?.identifier ?? null,
    );
  }
  if (project !== undefined) {
    applyRefChange(
      input,
      plannedChanges,
      "project",
      "projectId",
      issue.project?.id ?? null,
      project?.id ?? null,
      issue.project?.name ?? null,
      project?.name ?? null,
    );
  }
  if (cycle !== undefined) {
    applyRefChange(
      input,
      plannedChanges,
      "cycle",
      "cycleId",
      issue.cycle?.id ?? null,
      cycle?.id ?? null,
      cycleLabel(issue.cycle),
      cycleLabel(cycle),
    );
  }
}

function buildIssueUpdatePlan(
  issue: IssueSummary,
  options: IssueUpdateOptions,
  resolved: Awaited<ReturnType<typeof resolveUpdateFields>>,
): { input: Record<string, unknown>; plannedChanges: PlannedChanges } {
  const input: Record<string, unknown> = {};
  const plannedChanges: PlannedChanges = {};
  const {
    nextTeam,
    state,
    assignee,
    labels,
    addLabels,
    removeLabels,
    priority,
    parent,
    project,
    milestone,
    cycle,
    dueDate,
    estimate,
    description,
  } = resolved;

  applyScalarChange(input, plannedChanges, "title", issue.title, options.title);
  applyScalarChange(input, plannedChanges, "description", issue.description, description);
  applyTeamAndStateChanges(input, plannedChanges, issue, options, nextTeam, state);
  applyScalarChange(
    input,
    plannedChanges,
    "assignee",
    issue.assignee?.email ?? null,
    assignee === undefined ? undefined : (assignee?.email ?? null),
    "assigneeId",
  );
  if (assignee !== undefined) input.assigneeId = assignee?.id ?? null;
  applyScalarChange(input, plannedChanges, "priority", issue.priority, priority);
  applyOptionalRefs(input, plannedChanges, issue, parent, project, cycle);
  if (milestone !== undefined) {
    applyRefChange(
      input,
      plannedChanges,
      "milestone",
      "projectMilestoneId",
      issue.projectMilestone?.id ?? null,
      milestone?.id ?? null,
      issue.projectMilestone?.name ?? null,
      milestone?.name ?? null,
    );
  }
  applyScalarChange(input, plannedChanges, "dueDate", issue.dueDate ?? null, dueDate);
  applyScalarChange(input, plannedChanges, "estimate", issue.estimate ?? null, estimate);
  // The destination may use a different estimate scale even for the same value.
  if (input.teamId && estimate !== undefined) input.estimate = estimate;
  applyLabelChanges(input, plannedChanges, issue, labels, addLabels, removeLabels);

  return { input, plannedChanges };
}

export async function updateIssue(
  ref: string,
  options: IssueUpdateOptions,
): Promise<IssueMutationData> {
  const issue = await lookupIssue(ref, options, Boolean(options.label?.length));
  const resolved = await resolveUpdateFields(issue, options);
  if (resolved.labels) issue.labels = await completeIssueLabels(issue, options);
  const { input, plannedChanges } = buildIssueUpdatePlan(issue, options, resolved);
  await estimateSettings(resolved.nextTeam.id, [input], options);

  if (Object.keys(input).length === 0 || !options.apply) {
    return { applied: false, issue, input, plannedChanges };
  }

  const result = await executeGraphql<IssueUpdateResult>(
    ISSUE_UPDATE,
    { id: issue.id, input },
    await credentialOptions(options.debug),
  );
  if (!result.issueUpdate.success)
    throw new ConfigError("Linear reported the issue was not updated.");
  checkEstimates([{ requested: input.estimate, issue: result.issueUpdate.issue, id: issue.id }]);
  return { applied: true, issue, input, plannedChanges, result: result.issueUpdate.issue };
}

// Keep repeated row references local to this invocation. Applying a plan always
// creates a fresh scope and resolves the references again.
function cachedLookup<K extends string | string[] | undefined, T>(lookup: (ref: K) => Promise<T>) {
  const values = new Map<string, Promise<T>>();
  return (ref: K) => {
    if (ref === undefined) return lookup(ref);
    const key = JSON.stringify(ref);
    let result = values.get(key);
    if (!result) {
      result = lookup(ref);
      values.set(key, result);
    }
    return result;
  };
}

export async function resolveIssueCreateScope(
  options: Pick<IssueCreateOptions, "team" | "project" | "cycle" | "debug">,
) {
  const team = await resolveTeam(options.team, options);
  const project = options.project
    ? await resolveProject(options.project, team, options)
    : undefined;
  const cycle = await resolveCycleForTeam(options.cycle, team, options);
  return {
    team,
    project,
    cycle,
    state: cachedLookup((ref?: string) => resolveState(ref, team, options)),
    assignee: cachedLookup((ref?: string) => resolveAssignee(ref, options)),
    labels: cachedLookup((refs?: string[]) => resolveLabels(refs, team, options)),
    parent: cachedLookup((ref?: string) => resolveParentForCreate(ref, options)),
    milestone: cachedLookup((ref: string) => resolveMilestone(project?.id, ref, options)),
  };
}

export async function buildIssueCreateInput(options: IssueCreateOptions) {
  const scope = await resolveIssueCreateScope(options);
  const input = await buildScopedIssueCreateInput(options, scope);
  await estimateSettings(scope.team.id, [input], options);
  return input;
}

export async function buildScopedIssueCreateInput(
  options: Omit<IssueCreateOptions, "team" | "project" | "cycle">,
  scope: Awaited<ReturnType<typeof resolveIssueCreateScope>>,
) {
  const { team, project, cycle } = scope;
  if (options.milestone !== undefined && clearMilestone(options.milestone)) {
    throw new ConfigError("--milestone none is only valid for issue update or search.");
  }
  const description = await readOptionalText(
    options.description,
    options.descriptionFile,
    "description",
  );
  const state = await scope.state(options.state);
  const assignee = await scope.assignee(options.assignee);
  const labels = await scope.labels(options.label);
  const priority = parsePriority(options.priority);
  const dueDate = parseDueDate(options.dueDate);
  const estimate = parseEstimate(options.estimate);
  const parent = await scope.parent(options.parent);

  const input: Record<string, unknown> = { teamId: team.id, title: options.title };
  if (description !== undefined) input.description = description;
  if (state) input.stateId = state.id;
  if (assignee !== undefined) input.assigneeId = assignee?.id ?? null;
  if (labels) input.labelIds = labels.map((label) => label.id);
  if (project) input.projectId = project.id;
  if (options.milestone !== undefined) {
    input.projectMilestoneId = (await scope.milestone(options.milestone)).id;
  }
  if (cycle) input.cycleId = cycle.id;
  if (parent) input.parentId = parent.id;
  if (priority !== undefined) input.priority = priority;
  if (dueDate !== undefined && dueDate !== null) input.dueDate = dueDate;
  if (estimate !== undefined && estimate !== null) input.estimate = estimate;

  return input;
}

export async function createIssue(options: IssueCreateOptions): Promise<IssueCreateData> {
  const input = await buildIssueCreateInput(options);
  if (!options.apply) return { applied: false, input };

  const result = await executeGraphql<IssueCreateResult>(
    ISSUE_CREATE,
    { input },
    await credentialOptions(options.debug),
  );
  if (!result.issueCreate.success)
    throw new ConfigError("Linear reported the issue was not created.");
  checkEstimates([{ requested: input.estimate, issue: result.issueCreate.issue }]);
  return { applied: true, input, result: result.issueCreate.issue };
}

export async function getIssueTarget(ref: string, options: IssueCommandOptions) {
  if (!/^[a-z0-9-]+$/i.test(ref)) throw new ConfigError("Supply the issue identifier or UUID.");
  const issue = await getIssue(ref, options);
  if (
    !issue.id ||
    ![issue.identifier, issue.id].some((value) => value.toLowerCase() === ref.toLowerCase())
  )
    throw new ConfigError("Issue does not match the requested identifier or UUID.");
  return issue;
}

export async function commentOnIssue(
  ref: string,
  options: IssueCommandOptions & {
    body?: string;
    bodyFile?: string;
    replyTo?: string;
    apply?: boolean;
  },
): Promise<IssueCommentData> {
  const issue =
    options.replyTo === undefined
      ? await getIssue(ref, options)
      : await getIssueTarget(ref, options);
  const body = await readOptionalText(options.body, options.bodyFile, "body");
  if (!body?.trim()) throw new ConfigError("Comment body is required. Use --body or --body-file.");
  const input: { issueId: string; body: string; parentId?: string } = { issueId: issue.id, body };
  if (options.replyTo !== undefined) {
    input.parentId = (await getThreadRoot(options.replyTo, issue.id, options.debug)).id;
  }

  if (!options.apply) return { applied: false, issue, input };

  const result = await executeGraphql<CommentCreateResult>(
    COMMENT_CREATE,
    { input },
    await credentialOptions(options.debug),
  );
  if (!result.commentCreate.success)
    throw new ConfigError("Linear reported the comment was not created.");
  return { applied: true, issue, input, comment: result.commentCreate.comment };
}

export async function listIssueComments(
  ref: string,
  options: IssueCommandOptions & { limit?: number } = {},
): Promise<{ issue: IssueSummary; comments: IssueComment[] }> {
  const issue = await getIssue(ref, options);
  const limit = parseLimit(options.limit);
  const comments = await fetchNodes<IssueComment, IssueCommentsResult>(
    ISSUE_COMMENTS_QUERY,
    (data) => {
      if (!data.issue) throw new ConfigError(`No issue found for: ${ref}`);
      return data.issue.comments;
    },
    await credentialOptions(options.debug),
    { id: issue.id },
    { limit },
  );
  return { issue, comments };
}

export async function archiveIssue(
  ref: string,
  options: IssueCommandOptions & { apply?: boolean; trash?: boolean } = {},
): Promise<IssueArchiveData> {
  const issue = await getIssue(ref, options);
  const trash = options.trash ?? false;
  if (!options.apply) return { applied: false, issue, trash };

  const result = await executeGraphql<IssueArchiveResult>(
    ISSUE_ARCHIVE,
    { id: issue.id, trash },
    await credentialOptions(options.debug),
  );
  if (!result.issueArchive.success)
    throw new ConfigError("Linear reported the issue was not archived.");
  return { applied: true, issue, trash, result: result.issueArchive.entity };
}

export async function unarchiveIssue(
  ref: string,
  options: IssueCommandOptions & { apply?: boolean } = {},
): Promise<IssueUnarchiveData> {
  // Identifier lookups omit archived issues by default; unarchive must see them.
  const issue = await getIssue(ref, { ...options, includeArchived: true });
  if (!options.apply) return { applied: false, issue };

  const result = await executeGraphql<IssueUnarchiveResult>(
    ISSUE_UNARCHIVE,
    { id: issue.id },
    await credentialOptions(options.debug),
  );
  if (!result.issueUnarchive.success)
    throw new ConfigError("Linear reported the issue was not unarchived.");
  return { applied: true, issue, result: result.issueUnarchive.entity };
}

export async function listIssueRelations(
  ref: string,
  options: IssueCommandOptions = {},
): Promise<{
  issue: { id: string; identifier: string };
  relations: IssueRelation[];
  inverseRelations: IssueRelation[];
}> {
  const issue = await getIssue(ref, options);
  const creds = await credentialOptions(options.debug);
  const relations = await fetchAllNodes<IssueRelation, IssueOutgoingRelationsResult>(
    ISSUE_OUTGOING_RELATIONS_QUERY,
    (data) => {
      if (!data.issue) throw new ConfigError(`No issue found for: ${ref}`);
      return data.issue.relations;
    },
    creds,
    { id: issue.id },
  );
  const inverseRelations = await fetchAllNodes<IssueRelation, IssueIncomingRelationsResult>(
    ISSUE_INCOMING_RELATIONS_QUERY,
    (data) => {
      if (!data.issue) throw new ConfigError(`No issue found for: ${ref}`);
      return data.issue.inverseRelations;
    },
    creds,
    { id: issue.id },
  );
  return {
    issue: { id: issue.id, identifier: issue.identifier },
    relations,
    inverseRelations,
  };
}

export async function createIssueRelation(
  ref: string,
  options: IssueCommandOptions & {
    type: string;
    related: string;
    apply?: boolean;
  },
): Promise<{
  applied: boolean;
  input: Record<string, unknown>;
  issue: IssueSummary;
  related: IssueSummary;
  relation?: IssueRelation;
}> {
  const type = options.type.trim().toLowerCase();
  if (!ISSUE_RELATION_TYPES.includes(type as IssueRelationType)) {
    throw new ConfigError(
      `Relation type must be one of ${ISSUE_RELATION_TYPES.join(", ")}. Got: ${options.type}`,
    );
  }
  const issue = await getIssue(ref, options);
  const related = await getIssue(options.related, options);
  const input = { issueId: issue.id, relatedIssueId: related.id, type };
  if (!options.apply) return { applied: false, input, issue, related };

  const result = await executeGraphql<IssueRelationCreateResult>(
    ISSUE_RELATION_CREATE,
    { input },
    await credentialOptions(options.debug),
  );
  if (!result.issueRelationCreate.success)
    throw new ConfigError("Linear reported the issue relation was not created.");
  return {
    applied: true,
    input,
    issue,
    related,
    relation: result.issueRelationCreate.issueRelation,
  };
}

export async function deleteIssueRelation(
  id: string,
  options: IssueCommandOptions & { apply?: boolean } = {},
): Promise<{ applied: boolean; id: string }> {
  if (!id.trim()) throw new ConfigError("A relation ID is required.");
  if (!options.apply) return { applied: false, id };
  const result = await executeGraphql<IssueRelationDeleteResult>(
    ISSUE_RELATION_DELETE,
    { id },
    await credentialOptions(options.debug),
  );
  if (!result.issueRelationDelete.success)
    throw new ConfigError("Linear reported the issue relation was not deleted.");
  return { applied: true, id };
}

const lifecycleFields = {
  createdAt: "Created",
  updatedAt: "Updated",
  startedTriageAt: "Triage started",
  triagedAt: "Triaged",
  startedAt: "Started",
  completedAt: "Completed",
  canceledAt: "Canceled",
  archivedAt: "Archived",
  autoClosedAt: "Auto-closed",
  autoArchivedAt: "Auto-archived",
} as const;

const timingFields = {
  snoozedUntilAt: "Snoozed until",
  slaStartedAt: "SLA started",
  slaMediumRiskAt: "SLA medium risk",
  slaHighRiskAt: "SLA high risk",
  slaBreachesAt: "SLA deadline",
} as const;
const detailFields = { ...lifecycleFields, ...timingFields };
const detailKeys = Object.keys(detailFields) as (keyof typeof detailFields)[];
const lifecycleKeys = Object.keys(lifecycleFields) as (keyof typeof lifecycleFields)[];

export function formatIssue(issue: IssueSummary): string {
  const labels = issue.labels.nodes.map((label) => label.name).join(", ") || "(none)";
  const parent = issue.parent ? `${issue.parent.identifier} ${issue.parent.title}` : "(none)";
  const children = issue.children.nodes.map((child) => child.identifier).join(", ") || "(none)";
  const cycle = issue.cycle
    ? `${issue.cycle.name ?? `Cycle ${issue.cycle.number}`} (#${issue.cycle.number})`
    : "(none)";
  return [
    `${issue.identifier} ${issue.title}`,
    `State: ${issue.state.name} (${issue.state.type})`,
    `Team: ${issue.team.key} ${issue.team.name}`,
    `Assignee: ${issue.assignee ? `${issue.assignee.name} <${issue.assignee.email}>` : "(unassigned)"}`,
    `Creator: ${issue.creator?.email ?? "(none)"}`,
    `Delegate: ${issue.delegate?.email ?? "(none)"}`,
    ...detailKeys.filter((key) => issue[key]).map((key) => `${detailFields[key]}: ${issue[key]}`),
    `Priority: ${issue.priorityLabel}`,
    `Project: ${issue.project?.name ?? "(none)"}`,
    `Milestone: ${issue.projectMilestone?.name ?? "(none)"}`,
    `Cycle: ${cycle}`,
    `Due: ${issue.dueDate ?? "(none)"}`,
    `Estimate: ${issue.estimate ?? "(none)"}`,
    `Parent: ${parent}`,
    `Children: ${children}`,
    ...(issue.children.pageInfo?.hasNextPage
      ? [
          `Children incomplete. Run linear issue search --parent ${issue.identifier} --json, then use that search's pageInfo.endCursor with --after.`,
        ]
      : []),
    `Labels: ${labels}`,
    ...(issue.labels.pageInfo?.hasNextPage
      ? ["Labels incomplete. Only the first 50 are shown. See labels.pageInfo in --json."]
      : []),
    `Branch: ${issue.branchName}`,
    `Previous identifiers: ${issue.previousIdentifiers.join(", ") || "(none)"}`,
    `URL: ${issue.url}`,
    issue.description ? `Description:\n${issue.description}` : "Description: (none)",
  ].join("\n");
}

export function formatIssuesList(issues: IssueSearchHit[]): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  const table = {
    rows: issues.map((issue) => ({
      id: issue.identifier,
      title: issue.title,
      state: issue.state.name,
      milestone: issue.projectMilestone?.name ?? "",
      assignee: issue.assignee?.email ?? "",
      creator: issue.creator?.email ?? "",
      delegate: issue.delegate?.email ?? "",
      ...Object.fromEntries(lifecycleKeys.map((key) => [key, issue[key]?.slice(0, 10)])),
      snoozedUntilAt: issue.snoozedUntilAt,
      slaBreachesAt: issue.slaBreachesAt,
      priority: issue.priorityLabel,
      project: issue.project?.name ?? "",
      blockedBy: issue.dependencies?.blockedBy.map((peer) => peer.identifier).join(", "),
      blocks: issue.dependencies?.blocks.map((peer) => peer.identifier).join(", "),
    })),
    columns: [
      "id",
      "title",
      "state",
      "assignee",
      "priority",
      "project",
      ...(issues.some((issue) => issue.dependencies) ? ["blockedBy", "blocks"] : []),
    ],
  };
  for (const key of [
    "creator",
    "delegate",
    "slaBreachesAt",
    "snoozedUntilAt",
    ...lifecycleKeys,
  ] as const) {
    if (issues.some((issue) => issue[key])) table.columns.push(key);
  }
  if (issues.some((issue) => issue.projectMilestone)) table.columns.push("milestone");
  return table;
}

export function formatStatesList(states: WorkflowState[]): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  return {
    rows: states.map((state) => ({
      team: state.team.key,
      name: state.name,
      type: state.type,
      id: state.id,
    })),
    columns: ["team", "name", "type", "id"],
  };
}

export function formatCommentsList(comments: IssueComment[]): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  return {
    rows: comments.map((comment) => ({
      id: comment.id,
      user: comment.user?.email ?? comment.user?.name ?? "",
      created: comment.createdAt,
      body: (comment.body ?? "").replace(/\s+/g, " ").slice(0, 80),
    })),
    columns: ["id", "user", "created", "body"],
  };
}

export function formatRelationsList(
  relations: IssueRelation[],
  inverseRelations: IssueRelation[],
): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  const rows = [
    ...relations.map((relation) => ({
      direction: "out",
      type: relation.type,
      from: relation.issue.identifier,
      to: relation.relatedIssue.identifier,
      id: relation.id,
    })),
    ...inverseRelations.map((relation) => ({
      direction: "in",
      type: relation.type,
      from: relation.issue.identifier,
      to: relation.relatedIssue.identifier,
      id: relation.id,
    })),
  ];
  return { rows, columns: ["direction", "type", "from", "to", "id"] };
}
