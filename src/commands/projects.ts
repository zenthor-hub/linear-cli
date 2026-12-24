import { readFile } from "node:fs/promises";

import { ConfigError, ConflictError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  PROJECT_BY_ID_QUERY,
  PROJECT_CREATE,
  PROJECT_LIST_QUERY,
  PROJECT_REFERENCE_BY_ID_QUERY,
  PROJECT_STATUSES_QUERY,
  PROJECT_UPDATE_HEALTH_VALUES,
  type ListedProject,
  PROJECT_UPDATE,
  PROJECT_UPDATE_CREATE,
  PROJECT_UPDATES_QUERY,
  PROJECTS_QUERY,
  PROJECTS_DETAIL_QUERY,
  type ListedProjectStatus,
  type Project,
  type ProjectByIdResult,
  type ProjectCreateResult,
  type ProjectReference,
  type ProjectReferenceByIdResult,
  type ProjectStatus,
  type ProjectStatusesResult,
  type ProjectUpdate,
  type ProjectUpdateCreateResult,
  type ProjectUpdateHealth,
  type ProjectUpdateResult,
  type ProjectUpdatesResult,
  type ProjectReferencesResult,
  type ProjectsResult,
} from "../graphql/documents.ts";
import { fetchAllNodes, fetchNodes, type Connection } from "../graphql/paginate.ts";
import { unifiedDiff } from "../output/diff.ts";
import { parsePositiveLimit } from "./issues.ts";
import { credentialOptions, parsePriority, readTextInput, singleMatch } from "./shared.ts";
import { resolveTeam } from "./teams.ts";
import { resolveUser } from "./users.ts";

export interface ProjectCommandOptions {
  debug?: boolean;
  team?: string;
  includeArchived?: boolean;
  limit?: number;
}

interface ProjectWriteOptions {
  lead?: string;
  content?: string;
  contentFile?: string;
  description?: string;
  descriptionFile?: string;
  status?: string;
  priority?: string;
  debug?: boolean;
  apply?: boolean;
}

export interface ProjectCreateOptions extends ProjectWriteOptions {
  team: string;
  name: string;
}

export interface ProjectUpdateOptions extends ProjectCommandOptions, ProjectWriteOptions {
  expectUpdatedAt?: string;
  name?: string;
  startDate?: string;
  targetDate?: string;
}

export interface ProjectMutationData {
  readUpdatedAt: string;
  contentChange?: { diff: string };
  applied: boolean;
  project: Project;
  input: Record<string, unknown>;
  plannedChanges: Record<string, { from: unknown; to: unknown }>;
  result?: Project;
}

export interface ProjectPostUpdateOptions extends ProjectCommandOptions {
  body?: string;
  bodyFile?: string;
  health: string;
  apply?: boolean;
}

export interface ProjectPostUpdateData {
  applied: boolean;
  project: Project;
  input: Record<string, unknown>;
  plannedChanges: Record<string, { from: unknown; to: unknown }>;
  result?: ProjectUpdate;
}

export interface ProjectUpdatesData {
  project: ProjectReference;
  updates: ProjectUpdate[];
}

const DEFAULT_PROJECT_UPDATES_LIMIT = 50;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 255;
const PROJECT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

export function parseProjectDate(
  value: string | undefined,
  field: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (["none", "null", "clear"].includes(normalized)) return null;
  return validateDate(value, field, ", or none to clear");
}

function validateDate(value: string, field: string, hint = ""): string {
  const date = value.trim();
  if (!PROJECT_DATE_RE.test(date)) {
    throw new ConfigError(`Project ${field} must be YYYY-MM-DD${hint}.`);
  }
  const [yearText, monthText, dayText] = date.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    throw new ConfigError(`Project ${field} must be a valid YYYY-MM-DD date${hint}.`);
  }
  return date;
}

function validateProjectDescription(description: string | undefined): void {
  if (
    description !== undefined &&
    Array.from(description).length > PROJECT_DESCRIPTION_MAX_LENGTH
  ) {
    throw new ConfigError(
      `Project description must be ${PROJECT_DESCRIPTION_MAX_LENGTH} Unicode characters or fewer.`,
    );
  }
}

export function parseProjectUpdateHealth(value: string): ProjectUpdateHealth {
  if (value === "onTrack" || value === "atRisk" || value === "offTrack") return value;
  throw new ConfigError("Project-update health must be one of onTrack, atRisk, or offTrack.");
}

function projectFilter(team: { id: string } | undefined): Record<string, unknown> | undefined {
  return team ? { accessibleTeams: { some: { id: { eq: team.id } } } } : undefined;
}

function matchProject<T extends ProjectReference>(projects: T[], ref: string, teamKey?: string): T {
  const normalized = ref.toLowerCase();
  const matches = projects.filter(
    (project) => project.id === ref || project.name.toLowerCase() === normalized,
  );
  const emptyMessage = teamKey
    ? `No project found for ${teamKey}: ${ref}`
    : `No project found for: ${ref}`;
  const ambiguousMessage = teamKey
    ? `Project reference is ambiguous for ${teamKey}: ${ref}`
    : `Project reference is ambiguous: ${ref}`;
  return singleMatch(matches, emptyMessage, ambiguousMessage);
}

function applyArchivePolicy<T extends ProjectReference>(
  projects: T[],
  includeArchived: boolean,
): T[] {
  return includeArchived ? projects : projects.filter((project) => project.archivedAt === null);
}

interface ProjectResolutionScope {
  team?: { id: string; key: string };
  includeArchived: boolean;
  debug?: boolean;
}

async function resolveProjectReferenceInScope(
  ref: string,
  scope: ProjectResolutionScope,
): Promise<ProjectReference> {
  if (/^[0-9a-f-]{20,}$/i.test(ref) && !scope.team) {
    const data = await executeGraphql<ProjectReferenceByIdResult>(
      PROJECT_REFERENCE_BY_ID_QUERY,
      { id: ref },
      await credentialOptions(scope.debug),
    );
    if (data.project && (scope.includeArchived || data.project.archivedAt === null)) {
      return data.project;
    }
  }

  const projects = await fetchAllNodes<ProjectReference, ProjectReferencesResult>(
    PROJECTS_QUERY,
    (data) => data.projects,
    await credentialOptions(scope.debug),
    {
      filter: projectFilter(scope.team),
      includeArchived: scope.includeArchived,
    },
  );
  return matchProject(applyArchivePolicy(projects, scope.includeArchived), ref, scope.team?.key);
}

export async function resolveProjectReference(
  ref: string,
  options: ProjectCommandOptions = {},
): Promise<ProjectReference> {
  const team = options.team === undefined ? undefined : await resolveTeam(options.team, options);
  return resolveProjectReferenceInScope(ref, {
    team,
    includeArchived: options.includeArchived ?? false,
    debug: options.debug,
  });
}

export interface ProjectListOptions extends ProjectCommandOptions {
  name?: string;
  lead?: string;
  status?: string;
  health?: string;
  priority?: string;
  startFrom?: string;
  startTo?: string;
  targetFrom?: string;
  targetTo?: string;
  violatedDependencies?: boolean;
  after?: string;
}

function dateRange(field: string, from?: string, to?: string) {
  const gte = from === undefined ? undefined : validateDate(from, field);
  const lte = to === undefined ? undefined : validateDate(to, field);
  if (gte && lte && gte > lte) throw new ConfigError(`Invalid ${field} date range.`);
  return { gte, lte };
}

async function projectListFilter(options: ProjectListOptions) {
  const filter: Record<string, unknown> = {};
  if (options.name !== undefined) {
    if (!options.name.trim()) throw new ConfigError("--name cannot be empty.");
    filter.name = { containsIgnoreCase: options.name.trim() };
  }
  if (options.health !== undefined) {
    const values = [...PROJECT_UPDATE_HEALTH_VALUES, "outdated", "noUpdate"];
    if (!values.includes(options.health)) {
      throw new ConfigError(`--health must be one of ${values.join(", ")}.`);
    }
    filter.healthWithAge = { eq: options.health };
  }
  const priority = parsePriority(options.priority);
  if (priority !== undefined) filter.priority = { eq: priority };
  if (options.startFrom !== undefined || options.startTo !== undefined) {
    filter.startDate = dateRange("start", options.startFrom, options.startTo);
  }
  if (options.targetFrom !== undefined || options.targetTo !== undefined) {
    filter.targetDate = dateRange("target", options.targetFrom, options.targetTo);
  }
  if (options.violatedDependencies) filter.hasViolatedRelations = { eq: true };
  if (options.team) Object.assign(filter, projectFilter(await resolveTeam(options.team, options)));
  if (options.lead !== undefined) {
    const lead = await resolveUser(options.lead, { debug: options.debug });
    filter.lead = { id: { eq: lead.id } };
  }
  if (options.status !== undefined) {
    const status = await resolveProjectStatus(options.status, options);
    filter.status = { id: { eq: status.id } };
  }
  return Object.keys(filter).length ? filter : undefined;
}

export async function listProjects(
  options: ProjectListOptions = {},
): Promise<Connection<ListedProject>> {
  const limit = parsePositiveLimit(options.limit) ?? Infinity;
  let after = options.after ?? null;
  if (after !== null && !after.trim()) throw new ConfigError("--after cannot be empty.");
  const filter = await projectListFilter(options);
  const credentials = await credentialOptions(options.debug);
  const nodes: ListedProject[] = [];
  const seen = new Set([after]);
  for (let page = 0; page < 1000; page++) {
    // Request only the remaining rows so the cursor follows the last returned project.
    const first = Math.min(50, limit - nodes.length);
    const { projects } = await executeGraphql<{ projects: Connection<ListedProject> }>(
      PROJECT_LIST_QUERY,
      { first, after, filter, includeArchived: options.includeArchived ?? false },
      credentials,
    );
    nodes.push(...projects.nodes);
    const { pageInfo } = projects;
    if (!pageInfo.hasNextPage) return { nodes, pageInfo };
    after = pageInfo.endCursor;
    if (!after || seen.has(after)) throw new ConfigError("Invalid project pagination cursor.");
    if (nodes.length >= limit) return { nodes, pageInfo };
    seen.add(after);
  }
  throw new ConfigError("Project pagination limit reached. Use a smaller --limit.");
}

export async function getProject(
  ref: string,
  options: ProjectCommandOptions = {},
): Promise<Project> {
  const includeArchived = options.includeArchived ?? true;
  // Scope the lookup before fetching full Markdown and team details.
  if (/^[0-9a-f-]{20,}$/i.test(ref)) {
    const id =
      options.team === undefined
        ? ref
        : (await resolveProjectReference(ref, { ...options, includeArchived })).id;
    const { project } = await executeGraphql<ProjectByIdResult>(
      PROJECT_BY_ID_QUERY,
      { id },
      await credentialOptions(options.debug),
    );
    if (!project || (!includeArchived && project.archivedAt !== null)) {
      throw new ConfigError(`No project found for: ${ref}`);
    }
    return project;
  }

  const team = options.team === undefined ? undefined : await resolveTeam(options.team, options);
  const projects = await fetchAllNodes<Project, ProjectsResult>(
    PROJECTS_DETAIL_QUERY,
    (data) => data.projects,
    await credentialOptions(options.debug),
    {
      filter: { ...projectFilter(team), name: { eqIgnoreCase: ref } },
      includeArchived,
    },
  );
  return matchProject(applyArchivePolicy(projects, includeArchived), ref, team?.key);
}

export async function resolveProject(
  projectRef: string,
  team: { id: string; key: string },
  opts: { debug?: boolean; includeArchived?: boolean },
): Promise<ProjectReference> {
  return resolveProjectReferenceInScope(projectRef, {
    team,
    includeArchived: opts.includeArchived ?? false,
    debug: opts.debug,
  });
}

export async function listProjectStatuses(
  options: {
    debug?: boolean;
    includeArchived?: boolean;
  } = {},
): Promise<ListedProjectStatus[]> {
  return fetchAllNodes<ListedProjectStatus, ProjectStatusesResult>(
    PROJECT_STATUSES_QUERY,
    (data) => data.projectStatuses,
    await credentialOptions(options.debug),
    { includeArchived: options.includeArchived ?? false },
  );
}

export async function resolveProjectStatus(
  statusRef: string,
  options: { debug?: boolean } = {},
): Promise<ProjectStatus> {
  const normalized = statusRef.trim().toLowerCase();
  if (!normalized) throw new ConfigError("Project status reference is required.");
  const statuses = await listProjectStatuses(options);
  const matches = statuses.filter(
    (status) =>
      status.id === statusRef ||
      status.name.toLowerCase() === normalized ||
      status.type.toLowerCase() === normalized,
  );
  return singleMatch(
    matches,
    `No project status found for: ${statusRef}`,
    `Project status reference is ambiguous: ${statusRef}`,
  );
}

async function resolveProjectFields(options: ProjectWriteOptions) {
  const priority = parsePriority(options.priority);
  const description = await readOptionalText(
    options.description,
    options.descriptionFile,
    "description",
  );
  validateProjectDescription(description);
  const content = await readTextInput(options.content, options.contentFile, {
    inline: "content",
    file: "content-file",
  });
  if (content !== undefined && !content.trim()) {
    throw new ConfigError("Project overview content cannot be empty.");
  }
  const lead =
    options.lead === undefined
      ? undefined
      : options.lead.trim().toLowerCase() === "none"
        ? null
        : await resolveUser(options.lead, { debug: options.debug });
  const status =
    options.status === undefined
      ? undefined
      : await resolveProjectStatus(options.status, { debug: options.debug });
  return { description, status, priority, lead, content };
}

export async function createProject(options: ProjectCreateOptions) {
  const name = options.name.trim();
  if (!name) throw new ConfigError("Project name cannot be empty.");
  if (!options.team.trim()) throw new ConfigError("Project team is required.");
  const { description, status, priority, lead, content } = await resolveProjectFields(options);
  const team = await resolveTeam(options.team.trim(), options);
  const credentials = await credentialOptions(options.debug);
  const normalized = name.toLowerCase();
  const [existing] = await fetchNodes<ProjectReference, ProjectReferencesResult>(
    PROJECTS_QUERY,
    (data) => data.projects,
    credentials,
    {
      filter: { ...projectFilter(team), name: { containsIgnoreCase: name } },
      includeArchived: true,
    },
    {
      match: (project) => project.name.trim().toLowerCase() === normalized,
      limit: 1,
      maxPagesExceededMessage: "Could not finish checking for duplicate projects.",
    },
  );
  if (existing) {
    throw new ConfigError(
      `Project already exists for ${team.key}: ${existing.name} (${existing.id})${existing.archivedAt ? " [archived]" : ""}. See ${existing.url}`,
    );
  }

  const input = {
    name,
    teamIds: [team.id],
    ...(description !== undefined && { description }),
    ...(status && { statusId: status.id }),
    ...(lead && { leadId: lead.id }),
    ...(content !== undefined && { content }),
    ...(priority !== undefined && { priority }),
  };
  if (!options.apply) return { applied: false, team, input } as const;

  const { projectCreate } = await executeGraphql<ProjectCreateResult>(
    PROJECT_CREATE,
    { input },
    credentials,
  );
  if (!projectCreate.success || !projectCreate.project) {
    throw new ConfigError("Linear reported the project was not created.");
  }
  return { applied: true, team, input, result: projectCreate.project } as const;
}

function applyProjectScalarChange(
  input: Record<string, unknown>,
  plannedChanges: Record<string, { from: unknown; to: unknown }>,
  field: string,
  from: unknown,
  to: unknown,
): void {
  if (to === undefined || Object.is(from, to)) return;
  input[field] = to;
  plannedChanges[field] = { from, to };
}

function buildProjectUpdatePlan(
  project: Project,
  options: ProjectUpdateOptions,
  fields: Awaited<ReturnType<typeof resolveProjectFields>>,
  startDate: string | null | undefined,
  targetDate: string | null | undefined,
): {
  input: Record<string, unknown>;
  plannedChanges: Record<string, { from: unknown; to: unknown }>;
} {
  const input: Record<string, unknown> = {};
  const plannedChanges: Record<string, { from: unknown; to: unknown }> = {};
  const { description, status, priority, lead, content } = fields;

  applyProjectScalarChange(input, plannedChanges, "name", project.name, options.name);
  applyProjectScalarChange(input, plannedChanges, "priority", project.priority, priority);
  applyProjectScalarChange(
    input,
    plannedChanges,
    "description",
    project.description ?? null,
    description,
  );
  if (lead !== undefined && (lead?.id ?? null) !== (project.lead?.id ?? null)) {
    input.leadId = lead?.id ?? null;
    plannedChanges.lead = { from: project.lead?.name ?? null, to: lead?.name ?? null };
  }
  if (content !== undefined && content !== project.content) {
    input.content = content;
    plannedChanges.content = {
      from: `${project.content?.length ?? 0} chars`,
      to: `${content.length} chars`,
    };
  }
  if (status && status.id !== project.status.id) {
    input.statusId = status.id;
    plannedChanges.status = { from: project.status.name, to: status.name };
  }
  applyProjectScalarChange(
    input,
    plannedChanges,
    "startDate",
    project.startDate ?? null,
    startDate,
  );
  applyProjectScalarChange(
    input,
    plannedChanges,
    "targetDate",
    project.targetDate ?? null,
    targetDate,
  );

  return { input, plannedChanges };
}

export async function updateProject(
  ref: string,
  options: ProjectUpdateOptions = {},
): Promise<ProjectMutationData> {
  const expected = options.expectUpdatedAt?.trim();
  if (options.expectUpdatedAt !== undefined && !expected) {
    throw new ConfigError("--expect-updated-at cannot be empty.");
  }
  const project = await getProject(ref, options);
  if (expected !== undefined && expected !== project.updatedAt) {
    throw new ConflictError(
      "Project changed since the preview. Read it again and review a new diff.",
      expected,
      project.updatedAt,
    );
  }
  if (options.name !== undefined && !options.name.trim()) {
    throw new ConfigError("Project name cannot be empty.");
  }
  const fields = await resolveProjectFields(options);
  const startDate = parseProjectDate(options.startDate, "start date");
  const targetDate = parseProjectDate(options.targetDate, "target date");
  const { input, plannedChanges } = buildProjectUpdatePlan(
    project,
    options,
    fields,
    startDate,
    targetDate,
  );

  const contentChange =
    typeof input.content === "string"
      ? {
          diff: unifiedDiff(project.content ?? "", input.content, {
            from: `a/${project.id}`,
            to: `b/${project.id}`,
          }),
        }
      : undefined;
  const plan = { project, input, plannedChanges, readUpdatedAt: project.updatedAt, contentChange };
  if (Object.keys(input).length === 0 || !options.apply) {
    return { applied: false, ...plan };
  }

  if (contentChange) {
    if (!expected) {
      throw new ConfigError(
        "Overview edits with --apply require --expect-updated-at <readUpdatedAt from the dry run>.",
      );
    }
    // Linear has no atomic version check. Re-read by ID immediately before writing.
    const { project: fresh } = await executeGraphql<ProjectByIdResult>(
      PROJECT_BY_ID_QUERY,
      { id: project.id },
      await credentialOptions(options.debug),
    );
    if (!fresh || fresh.updatedAt !== expected || fresh.content !== project.content) {
      throw new ConflictError(
        "Project changed while preparing the edit. Nothing was written.",
        expected,
        fresh?.updatedAt ?? "unavailable",
      );
    }
  }

  const result = await executeGraphql<ProjectUpdateResult>(
    PROJECT_UPDATE,
    { id: project.id, input },
    await credentialOptions(options.debug),
  );
  if (!result.projectUpdate.success || !result.projectUpdate.project) {
    throw new ConfigError("Linear reported the project was not updated.");
  }
  return {
    applied: true,
    ...plan,
    result: result.projectUpdate.project,
  };
}

export async function postProjectUpdate(
  ref: string,
  options: ProjectPostUpdateOptions,
): Promise<ProjectPostUpdateData> {
  const project = await getProject(ref, options);
  const body = await readOptionalText(options.body, options.bodyFile, "body");
  if (!body?.trim()) {
    throw new ConfigError("Project update body is required. Use --body or --body-file.");
  }
  const health = parseProjectUpdateHealth(options.health);
  const input = { projectId: project.id, body, health };
  const plannedChanges: Record<string, { from: unknown; to: unknown }> = {
    body: { from: null, to: body },
    health: { from: project.health ?? null, to: health },
  };

  if (!options.apply) {
    return { applied: false, project, input, plannedChanges };
  }

  const result = await executeGraphql<ProjectUpdateCreateResult>(
    PROJECT_UPDATE_CREATE,
    { input },
    await credentialOptions(options.debug),
  );
  if (!result.projectUpdateCreate.success || !result.projectUpdateCreate.projectUpdate) {
    throw new ConfigError("Linear reported the project update was not created.");
  }
  return {
    applied: true,
    project,
    input,
    plannedChanges,
    result: result.projectUpdateCreate.projectUpdate,
  };
}

export async function listProjectUpdates(
  ref: string,
  options: ProjectCommandOptions = {},
): Promise<ProjectUpdatesData> {
  const includeArchived = options.includeArchived ?? false;
  const project = await resolveProjectReference(ref, { ...options, includeArchived });
  const limit = parsePositiveLimit(options.limit, DEFAULT_PROJECT_UPDATES_LIMIT);
  const updates = await fetchNodes<ProjectUpdate, ProjectUpdatesResult>(
    PROJECT_UPDATES_QUERY,
    (data) => data.projectUpdates,
    await credentialOptions(options.debug),
    {
      filter: { project: { id: { eq: project.id } } },
      includeArchived,
    },
    { limit },
  );
  return { project, updates };
}

export function formatProject(project: Project): string {
  const updates = project.projectUpdates.nodes;
  const latest = updates[0];
  return [
    project.name,
    `Status: ${project.status.name} (${project.status.type})`,
    `Priority: ${project.priorityLabel}`,
    `Lead: ${project.lead?.name ?? "(none)"}`,
    `Progress: ${Math.round(project.progress * 100)}%`,
    `Teams: ${project.teams.nodes.map((team) => team.key).join(", ")}${project.teams.pageInfo.hasNextPage ? ", …" : ""}`,
    `Updated: ${project.updatedAt}`,
    `State: ${project.state}`,
    `Health: ${project.health ?? "(none)"}`,
    `Dates: ${project.startDate ?? "(no start)"} -> ${project.targetDate ?? "(no target)"}`,
    `Description: ${project.description ?? "(none)"}`,
    `Recent updates: ${updates.length}${latest ? ` (latest ${latest.health}, ${latest.createdAt.slice(0, 10)})` : ""}`,
    `URL: ${project.url}`,
    `ID: ${project.id}`,
    `Overview:\n${project.content ?? "(none)"}`,
  ].join("\n");
}

function formatListDate(date: string | null, resolution: ListedProject["targetDateResolution"]) {
  if (!date) return "";
  const year = date.slice(0, 4);
  const month = Number(date.slice(5, 7));
  switch (resolution) {
    case "year":
      return year;
    case "halfYear":
      return `${year} H${Math.ceil(month / 6)}`;
    case "quarter":
      return `${year} Q${Math.ceil(month / 3)}`;
    case "month":
      return date.slice(0, 7);
    default:
      return date;
  }
}

export function formatProjectsList(projects: ListedProject[]): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  return {
    rows: projects.map((project) => ({
      name: project.name,
      status: project.status.name,
      priority: project.priorityLabel,
      state: project.state,
      lastHealth: project.health ?? "",
      start: formatListDate(project.startDate, project.startDateResolution),
      target: formatListDate(project.targetDate, project.targetDateResolution),
      lead: project.lead?.name ?? "",
      progress: `${Math.round(project.progress * 100)}%`,
      id: project.id,
    })),
    columns: [
      "name",
      "status",
      "priority",
      "state",
      "lead",
      "progress",
      "lastHealth",
      "start",
      "target",
      "id",
    ],
  };
}

function updateBodyPreview(body: string): string {
  const oneLine = body.replace(/\s+/g, " ").trim();
  return oneLine.length > 80 ? `${oneLine.slice(0, 77)}...` : oneLine;
}

export function formatProjectUpdatesList(updates: ProjectUpdate[]): {
  rows: Record<string, unknown>[];
  columns: string[];
} {
  return {
    rows: updates.map((update) => ({
      id: update.id,
      health: update.health,
      created: update.createdAt.slice(0, 10),
      body: updateBodyPreview(update.body),
      url: update.url,
    })),
    columns: ["id", "health", "created", "body", "url"],
  };
}
