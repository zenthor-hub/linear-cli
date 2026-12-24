import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { CliError, ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import { BATCH_UPDATE_TARGETS, ISSUE_BATCH_UPDATE } from "../graphql/documents.ts";
import { successEnvelope } from "../output/format.ts";
import { resolveBatchLabels } from "./batch-labels.ts";
import { checkEstimates, estimateSettings, estimateValue } from "./estimates.ts";
import {
  ISSUE_IDENTIFIER,
  parseDueDate,
  parseEstimate,
  resolveAssignee,
  resolveCycleForTeam,
} from "./issues.ts";
import { credentialOptions, parsePriority, readTextInput, singleMatch } from "./shared.ts";

export interface BatchUpdateOptions {
  addLabel?: string[];
  removeLabel?: string[];
  priority?: string;
  dueDate?: string;
  estimate?: string;
  assignee?: string;
  cycle?: string;
  plan?: string;
  apply?: boolean;
  debug?: boolean;
}

const key = z.string().trim().min(1);
const issueSchema = z.object({
  id: z.guid().toLowerCase(),
  identifier: key,
  labelIds: z
    .array(key)
    .refine((ids) => new Set(ids).size === ids.length)
    .transform((ids) => ids.sort()),
  team: z.object({ id: key, key }),
  updatedAt: z.iso.datetime({ offset: true }),
  archivedAt: z.null(),
  trashed: z.literal(false).nullable(),
  priority: z.int().min(0).max(4),
  dueDate: z.iso.date().nullable(),
  estimate: estimateValue.nullable(),
  assignee: z.object({ id: key }).nullable(),
  cycle: z.object({ id: key }).nullable(),
});
const snapshotSchema = z.object({
  viewer: z.object({ id: key }),
  organization: z.object({ id: key, urlKey: key }),
  issues: z.object({
    pageInfo: z.object({ hasNextPage: z.literal(false) }),
    nodes: z.array(issueSchema).min(1).max(50),
  }),
});
const resultSchema = z.object({
  issueBatchUpdate: z.object({ success: z.literal(true), issues: z.array(issueSchema) }),
});

function sharedPatch(options: BatchUpdateOptions) {
  const priority = parsePriority(options.priority);
  const dueDate = parseDueDate(options.dueDate);
  const estimate = parseEstimate(options.estimate);
  if (
    priority === undefined &&
    dueDate === undefined &&
    estimate === undefined &&
    options.assignee === undefined &&
    !options.addLabel?.length &&
    !options.removeLabel?.length &&
    options.cycle === undefined
  ) {
    throw new ConfigError(
      "Provide --priority, --due-date, --estimate, --assignee, --cycle, --add-label or --remove-label.",
    );
  }
  if (dueDate && !z.iso.date().safeParse(dueDate).success)
    throw new ConfigError("Invalid due date.");

  return {
    ...(priority !== undefined && { priority }),
    ...(dueDate !== undefined && { dueDate }),
    ...(estimate !== undefined && { estimate }),
  };
}

function targetFilter(ref: string) {
  if (z.guid().safeParse(ref).success) return { id: { eq: ref.toLowerCase() } };
  const match = ISSUE_IDENTIFIER.exec(ref);
  const number = Number(match?.[2]);
  if (!match?.[1] || !Number.isSafeInteger(number) || number < 1) {
    throw new ConfigError(`Expected an issue identifier or UUID: ${ref}`);
  }
  return { team: { key: { eq: match[1].toUpperCase() } }, number: { eq: number } };
}

async function readPlan(path: string): Promise<unknown> {
  const text = await readTextInput(undefined, path, { inline: "plan", file: "plan" });
  try {
    return JSON.parse(text ?? "");
  } catch {
    throw new ConfigError("Expected the complete --json dry run in --plan.");
  }
}

function values({
  labelIds,
  priority,
  dueDate,
  estimate,
  assignee,
  cycle,
}: z.infer<typeof issueSchema>) {
  return {
    labelIds,
    priority,
    dueDate,
    estimate,
    assigneeId: assignee?.id ?? null,
    cycleId: cycle?.id ?? null,
  };
}

async function resolveReferences(
  options: BatchUpdateOptions,
  team: { id: string; key: string },
  viewerId: string,
  credentials: ExecuteOptions,
) {
  const lookup = { credentials, debug: options.debug };
  const me = options.assignee?.trim().toLowerCase() === "me";
  const assignee = me ? undefined : await resolveAssignee(options.assignee, lookup);
  if (
    assignee &&
    (!key.safeParse(assignee.id).success ||
      assignee.active !== true ||
      assignee.archivedAt !== null)
  )
    throw new ConfigError("Expected an active assignee.");
  const assigneeId = me ? viewerId : (assignee?.id ?? null);
  const cycle = await resolveCycleForTeam(options.cycle, team, lookup);
  if (
    cycle &&
    (!key.safeParse(cycle.id).success ||
      cycle.team.id !== team.id ||
      (options.cycle?.toLowerCase() === "active" && !cycle.isActive) ||
      (options.cycle?.toLowerCase() === "next" && !cycle.isNext))
  )
    throw new ConfigError("Cycle does not match the requested team or period.");
  const fields = {
    ...(options.assignee !== undefined && { assigneeId }),
    ...(cycle !== undefined && { cycleId: cycle?.id ?? null }),
  };
  return {
    fields,
    references: {
      ...(options.assignee !== undefined && { assigneeRef: options.assignee }),
      ...(options.cycle !== undefined && { cycleRef: options.cycle, cycle }),
    },
  };
}

export async function batchUpdateIssues(refs: string[], options: BatchUpdateOptions) {
  if (refs.length < 1 || refs.length > 50) throw new ConfigError("Specify 1–50 issues.");
  if (options.apply && !options.plan) throw new ConfigError("--apply requires a reviewed --plan.");
  const patch = sharedPatch(options);
  const targets = refs.map(targetFilter);
  const saved = options.plan ? await readPlan(options.plan) : undefined;
  const credentials = { ...(await credentialOptions(options.debug)), refreshOnUnauthorized: false };
  const snapshot = snapshotSchema.safeParse(
    await executeGraphql(BATCH_UPDATE_TARGETS, { targets }, credentials),
  );
  if (!snapshot.success)
    throw new ConfigError(
      "Incomplete or invalid batch identity or issues. Check for archived or trashed targets.",
    );
  const { viewer, organization, issues } = snapshot.data;
  const team = issues.nodes[0]?.team;
  if (!team || issues.nodes.some((node) => !isDeepStrictEqual(node.team, team)))
    throw new ConfigError("Batch updates require one team.");
  const { fields, references } = await resolveReferences(options, team, viewer.id, credentials);
  const labels = await resolveBatchLabels(
    options.addLabel,
    options.removeLabel,
    team.id,
    credentials,
  );
  const input = { ...patch, ...fields, ...labels?.input };
  const seen = new Set<string>();
  const rows = refs.map((ref) => {
    const issue = singleMatch(
      issues.nodes.filter(
        (node) => node.id === ref.toLowerCase() || node.identifier === ref.toUpperCase(),
      ),
      `No issue found for: ${ref}`,
      `Ambiguous issue: ${ref}`,
    );
    if (seen.has(issue.id)) throw new ConfigError(`Duplicate issue: ${ref}`);
    seen.add(issue.id);
    const before = values(issue);
    const after = {
      ...before,
      ...patch,
      ...fields,
      labelIds: labels ? labels.after(issue.labelIds, issue.identifier) : issue.labelIds,
    };
    return {
      ref,
      id: issue.id,
      identifier: issue.identifier,
      updatedAt: issue.updatedAt,
      before,
      after,
      changed: !isDeepStrictEqual(before, after),
    };
  });
  if (rows.length !== issues.nodes.length) throw new ConfigError("Unexpected batch targets.");
  const changes = rows.filter((row) => row.changed);
  const ids = changes.map((row) => row.id);
  const preview = {
    applied: false,
    profile: credentials.credential.profile ?? null,
    workspace: organization,
    viewerId: viewer.id,
    team,
    ...references,
    ...(labels && { labels: labels.references }),
    ...(await estimateSettings(team.id, ids.length ? [input] : [], credentials)),
    rows,
    ids,
    input,
  };
  if (
    saved !== undefined &&
    !isDeepStrictEqual(saved, successEnvelope("issue.batch-update", preview))
  ) {
    throw new ConfigError(
      "Reviewed plan differs from the current identity, targets or changes. Review a new --json dry run.",
    );
  }
  if (!options.apply || !ids.length) return preview;

  let result: z.infer<typeof issueSchema>[];
  try {
    const { issueBatchUpdate } = resultSchema.parse(
      await executeGraphql(ISSUE_BATCH_UPDATE, { ids, input }, credentials),
    );
    result = issueBatchUpdate.issues;
    if (result.length !== ids.length) throw new Error("Unexpected result count.");
    const byId = new Map(result.map((issue) => [issue.id, issue]));
    for (const row of changes) {
      const issue = byId.get(row.id);
      if (!issue || issue.identifier !== row.identifier || !isDeepStrictEqual(issue.team, team))
        throw new Error("Unexpected issue identity.");
      // Confirm the entire batch before classifying a scale adjustment.
      const actual = values(issue);
      if (input.estimate !== undefined) actual.estimate = input.estimate;
      if (!isDeepStrictEqual(actual, row.after)) throw new Error("Unexpected batch values.");
    }
  } catch (cause) {
    throw new CliError("Batch outcome uncertain. Inspect every target before retrying.", { cause });
  }
  checkEstimates(result.map((issue) => ({ issue, requested: input.estimate })));
  return { ...preview, applied: true, result };
}

export function formatBatchUpdate(data: Awaited<ReturnType<typeof batchUpdateIssues>>) {
  const status = data.applied ? "Applied" : data.ids.length ? "Dry run" : "No changes";
  return [
    `${status}: ${data.workspace.urlKey}/${data.team?.key} (${data.ids.length} of ${data.rows.length})`,
    ...data.rows.map(
      (row) =>
        `${row.identifier} ${row.changed ? JSON.stringify(row.before) + " -> " + JSON.stringify(row.after) : "unchanged"}`,
    ),
  ].join("\n");
}
