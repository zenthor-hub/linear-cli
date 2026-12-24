import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  PROJECT_MILESTONE_CREATE,
  PROJECT_MILESTONE_UPDATE,
  PROJECT_MILESTONES_QUERY,
  type ProjectMilestone,
  type ProjectMilestonePayload,
  type ProjectMilestonesResult,
} from "../graphql/documents.ts";
import { fetchNodes } from "../graphql/paginate.ts";
import { parsePositiveLimit } from "./issues.ts";
import {
  parseProjectDate,
  resolveProjectReference,
  type ProjectCommandOptions,
} from "./projects.ts";
import { credentialOptions, readTextInput, singleMatch } from "./shared.ts";

export interface MilestoneListOptions extends ProjectCommandOptions {
  project: string;
}

export interface MilestoneWriteOptions {
  project: string;
  team?: string;
  name?: string;
  description?: string;
  descriptionFile?: string;
  targetDate?: string;
  apply?: boolean;
  debug?: boolean;
}

async function fetchMilestones(
  projectId: string,
  options: Pick<ProjectCommandOptions, "debug" | "includeArchived" | "limit">,
) {
  return fetchNodes<ProjectMilestone, ProjectMilestonesResult>(
    PROJECT_MILESTONES_QUERY,
    (data) => {
      const connection = data.project.projectMilestones;
      if (connection.pageInfo.hasNextPage && !connection.pageInfo.endCursor) {
        throw new ConfigError("Could not finish reading project milestones. Missing page cursor.");
      }
      return connection;
    },
    await credentialOptions(options.debug),
    { projectId, includeArchived: options.includeArchived ?? false },
    {
      limit: options.limit,
      maxPagesExceededMessage: "Could not finish reading project milestones.",
    },
  );
}

export async function listMilestones(options: MilestoneListOptions) {
  const limit = parsePositiveLimit(options.limit, 50);
  const project = await resolveProjectReference(options.project, options);
  const milestones = await fetchMilestones(project.id, { ...options, limit });
  return { project, milestones };
}

function matchMilestone(milestones: ProjectMilestone[], ref: string) {
  const normalized = ref.trim().toLowerCase();
  if (!normalized) throw new ConfigError("A milestone name or ID is required.");
  return singleMatch(
    milestones.filter((m) => m.id === ref || m.name.trim().toLowerCase() === normalized),
    `No milestone found in this project for: ${ref}`,
    `Ambiguous milestone name: ${ref}. Use a milestone ID.`,
  );
}

export async function resolveMilestone(
  projectId: string | undefined,
  ref: string,
  options: { debug?: boolean; includeArchived?: boolean },
) {
  if (!projectId) throw new ConfigError("--milestone requires a project. Specify --project.");
  const milestones = await fetchMilestones(projectId, {
    debug: options.debug,
    includeArchived: options.includeArchived,
  });
  return matchMilestone(milestones, ref);
}

async function prepareMilestone(options: MilestoneWriteOptions, ref?: string) {
  const name = options.name?.trim();
  if ((ref === undefined || name !== undefined) && !name) {
    throw new ConfigError("Milestone name cannot be empty.");
  }
  const description = await readTextInput(options.description, options.descriptionFile, {
    inline: "description",
    file: "description-file",
  });
  if (description !== undefined && !description.trim()) {
    throw new ConfigError("Milestone description cannot be empty.");
  }
  const targetDate = parseProjectDate(options.targetDate, "milestone target date");
  const project = await resolveProjectReference(options.project, options);
  const all = await fetchMilestones(project.id, { debug: options.debug, includeArchived: true });
  const milestone =
    ref === undefined
      ? undefined
      : matchMilestone(
          all.filter((m) => !m.archivedAt),
          ref,
        );
  if (name && name !== milestone?.name) {
    const duplicate = all.find(
      (m) => m.id !== milestone?.id && m.name.trim().toLowerCase() === name.toLowerCase(),
    );
    if (duplicate) {
      throw new ConfigError(
        `Milestone already exists in ${project.name}: ${duplicate.name} (${duplicate.id})${duplicate.archivedAt ? " [archived]" : ""}.`,
      );
    }
  }

  const input: Record<string, unknown> = {};
  const plannedChanges: Record<string, { from: unknown; to: unknown }> = {};
  if (!milestone) input.projectId = project.id;
  const fields = { name, description, targetDate };
  for (const field of ["name", "description", "targetDate"] as const) {
    const from = milestone?.[field] ?? null;
    const to = fields[field];
    if (to === undefined || from === to) continue;
    input[field] = to;
    plannedChanges[field] = { from, to };
  }
  return { project, milestone, input, plannedChanges };
}

export async function createMilestone(options: MilestoneWriteOptions & { name: string }) {
  const plan = await prepareMilestone(options);
  if (!options.apply) return { applied: false, ...plan } as const;

  const { projectMilestoneCreate } = await executeGraphql<{
    projectMilestoneCreate: ProjectMilestonePayload;
  }>(PROJECT_MILESTONE_CREATE, { input: plan.input }, await credentialOptions(options.debug));
  if (!projectMilestoneCreate.success || !projectMilestoneCreate.projectMilestone) {
    throw new ConfigError("Linear reported the milestone was not created.");
  }
  return { applied: true, ...plan, result: projectMilestoneCreate.projectMilestone } as const;
}

export async function updateMilestone(ref: string, options: MilestoneWriteOptions) {
  const plan = await prepareMilestone(options, ref);
  if (!plan.milestone || !options.apply || !Object.keys(plan.input).length) {
    return { applied: false, ...plan } as const;
  }
  const { projectMilestoneUpdate } = await executeGraphql<{
    projectMilestoneUpdate: ProjectMilestonePayload;
  }>(
    PROJECT_MILESTONE_UPDATE,
    { id: plan.milestone.id, input: plan.input },
    await credentialOptions(options.debug),
  );
  if (!projectMilestoneUpdate.success || !projectMilestoneUpdate.projectMilestone) {
    throw new ConfigError("Linear reported the milestone was not updated.");
  }
  return { applied: true, ...plan, result: projectMilestoneUpdate.projectMilestone } as const;
}
