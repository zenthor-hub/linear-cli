import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { CliError, ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import {
  BATCH_EXISTING_ISSUES_QUERY,
  ISSUE_BATCH_CREATE,
  VIEWER_QUERY,
  type BatchExistingIssuesResult,
  type IssueBatchCreateResult,
  type ViewerResult,
} from "../graphql/documents.ts";
import { checkEstimates, estimateSettings, estimateValue } from "./estimates.ts";
import { buildScopedIssueCreateInput, resolveIssueCreateScope } from "./issues.ts";
import { credentialOptions, readTextInput } from "./shared.ts";

export interface IssueBatchOptions {
  file: string;
  plan?: string;
  apply?: boolean;
  debug?: boolean;
}

const ref = z.string().trim().min(1);
const rowSchema = z.strictObject({
  key: ref,
  title: ref,
  description: z.string().optional(),
  priority: z.union([ref, z.int().min(0).max(4)]).optional(),
  estimate: estimateValue.optional(),
  dueDate: z.iso.date().optional(),
  state: ref.optional(),
  assignee: ref.optional(),
  labels: z.array(ref).optional(),
  milestone: ref.optional(),
  parentKey: ref.optional(),
  parent: ref.optional(),
});
const batchSchema = z.strictObject({
  team: ref,
  project: ref.optional(),
  cycle: ref.optional(),
  issues: z.array(rowSchema).min(1).max(50),
});

type BatchRow = z.infer<typeof rowSchema>;

// Only reuse the generated UUIDs. Rebuild and compare the entire plan before sending it.
const previewSchema = z.object({
  ok: z.literal(true),
  operation: z.literal("issue.batch-create"),
  data: z.looseObject({
    applied: z.literal(false),
    profile: z.string().nullable(),
    workspace: z.strictObject({ id: z.string(), urlKey: z.string() }),
    viewerId: z.string(),
    mapping: z
      .array(z.strictObject({ key: ref, id: z.uuidv4().toLowerCase() }))
      .min(1)
      .max(50),
  }),
});

async function readJson(path: string, flag: string): Promise<unknown> {
  const text = await readTextInput(undefined, path, { inline: flag, file: flag });
  try {
    return JSON.parse(text ?? "");
  } catch {
    throw new ConfigError(`Expected valid JSON in --${flag}.`);
  }
}

async function readPlan(path: string) {
  const saved = previewSchema.safeParse(await readJson(path, "plan"));
  if (!saved.success) throw new ConfigError("Expected the complete --json dry run in --plan.");
  return saved.data.data;
}

function orderParentsFirst(rows: BatchRow[]) {
  const byKey = new Map<string, BatchRow>();
  for (const row of rows) {
    if (byKey.has(row.key)) throw new ConfigError(`Duplicate issue key: ${row.key}`);
    if (row.parent && row.parentKey) {
      throw new ConfigError(`${row.key}: choose either parent or parentKey.`);
    }
    byKey.set(row.key, row);
  }
  const visiting = new Set<string>();
  const ordered = new Map<string, BatchRow>();
  function visit(row: BatchRow) {
    if (ordered.has(row.key)) return;
    if (visiting.has(row.key)) throw new ConfigError(`Parent cycle at ${row.key}.`);
    visiting.add(row.key);
    if (row.parentKey) {
      const parent = byKey.get(row.parentKey);
      if (!parent) throw new ConfigError(`${row.key}: unknown parentKey ${row.parentKey}.`);
      visit(parent);
    }
    visiting.delete(row.key);
    ordered.set(row.key, row);
  }
  for (const row of rows) visit(row);
  return [...ordered.values()];
}

async function resolveBatch(
  batch: z.infer<typeof batchSchema>,
  rows: BatchRow[],
  ids: Map<string, string>,
  credentials: ExecuteOptions,
  preview: Awaited<ReturnType<typeof readPlan>> | undefined,
) {
  const { viewer, organization } = await executeGraphql<ViewerResult>(
    VIEWER_QUERY,
    {},
    credentials,
  );
  const profile = credentials.credential.profile ?? null;
  if (preview) {
    if (
      preview.profile !== profile ||
      preview.workspace.id !== organization.id ||
      preview.viewerId !== viewer.id
    ) {
      throw new ConfigError(
        "Batch identity differs from the reviewed plan. Check the profile, workspace and user.",
      );
    }
    // A previous attempt can have succeeded even if a cycle rolled over or a milestone was renamed.
    await checkExisting([...ids.values()], credentials);
  }
  const debug = credentials.debug;
  const scope = await resolveIssueCreateScope({
    team: batch.team,
    project: batch.project,
    cycle: batch.cycle,
    debug,
  });
  const issues: Record<string, unknown>[] = [];
  const mapping = [];
  for (const row of rows) {
    const id = ids.get(row.key);
    if (!id) throw new ConfigError(`Missing plan ID for ${row.key}.`);
    mapping.push({ key: row.key, id });
    const fields = await buildScopedIssueCreateInput(
      {
        milestone: row.milestone,
        title: row.title,
        debug,
        description: row.description,
        priority: row.priority?.toString(),
        estimate: row.estimate?.toString(),
        dueDate: row.dueDate,
        state: row.state,
        assignee: row.assignee,
        label: row.labels,
        parent: row.parent,
      },
      scope,
    );
    if (row.parentKey) fields.parentId = ids.get(row.parentKey);
    issues.push({ ...fields, id });
  }
  return {
    applied: false,
    profile,
    workspace: { id: organization.id, urlKey: organization.urlKey },
    viewerId: viewer.id,
    team: { id: scope.team.id, key: scope.team.key },
    mapping,
    ...(await estimateSettings(scope.team.id, issues, credentials)),
    input: { issues },
  };
}

async function checkExisting(ids: string[], credentials: ExecuteOptions) {
  const { issues } = await executeGraphql<BatchExistingIssuesResult>(
    BATCH_EXISTING_ISSUES_QUERY,
    { ids },
    credentials,
  );
  if (issues.nodes.length) {
    throw new ConfigError(
      `Plan IDs already exist: ${issues.nodes.map((issue) => issue.identifier).join(", ")}. No new write attempted. Inspect those issues before continuing.`,
    );
  }
}

export async function batchCreateIssues(options: IssueBatchOptions) {
  if (options.apply && !options.plan) {
    throw new ConfigError("Save the --json dry run and pass it with --plan before using --apply.");
  }
  if (options.file === "-" && options.plan === "-") {
    throw new ConfigError("Only one of --file and --plan can read stdin.");
  }
  const spec = batchSchema.safeParse(await readJson(options.file, "file"));
  if (!spec.success) throw new ConfigError(z.prettifyError(spec.error));
  const rows = orderParentsFirst(spec.data.issues);
  const preview = options.plan ? await readPlan(options.plan) : undefined;
  const ids = new Map(
    preview
      ? preview.mapping.map(({ key, id }) => [key, id])
      : rows.map((row) => [row.key, randomUUID()]),
  );
  if (
    ids.size !== rows.length ||
    new Set(ids.values()).size !== rows.length ||
    rows.some((row) => !ids.has(row.key))
  ) {
    throw new ConfigError("Plan must have one unique UUID for each issue key.");
  }

  const credentials = { ...(await credentialOptions(options.debug)), refreshOnUnauthorized: false };
  const plan = await resolveBatch(spec.data, rows, ids, credentials, preview);
  if (preview && !isDeepStrictEqual(plan, preview)) {
    throw new ConfigError(
      "Batch differs from the reviewed plan. Check the profile, workspace and inputs.",
    );
  }
  if (!options.apply) return plan;

  const response = await executeGraphql<IssueBatchCreateResult>(
    ISSUE_BATCH_CREATE,
    { input: plan.input },
    credentials,
  ).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Request failed";
    throw new CliError(
      `${message}. Batch outcome unconfirmed. Recheck the same --plan without --apply before retrying.`,
    );
  });
  const payload = response.issueBatchCreate;
  if (payload?.success === false) throw new CliError("Linear reported batch creation failed.");
  const issues = payload?.issues;
  if (payload?.success !== true || !Array.isArray(issues) || issues.length !== ids.size) {
    throw new CliError("Incomplete batch response. Recheck the same --plan without --apply.");
  }
  const byId = new Map(issues.map((issue) => [issue.id, issue]));
  const result = plan.mapping.map(({ key, id }) => {
    const issue = byId.get(id);
    if (!issue)
      throw new CliError("Incomplete batch response. Recheck the same --plan without --apply.");
    return { key, ...issue };
  });
  checkEstimates(
    result.map((issue, index) => ({ issue, requested: plan.input.issues[index]?.estimate })),
  );
  return { ...plan, applied: true, result };
}

export function formatIssueBatch(data: Awaited<ReturnType<typeof batchCreateIssues>>) {
  if ("result" in data) {
    return data.result.map((issue) => `${issue.key}: ${issue.identifier} ${issue.url}`).join("\n");
  }
  return `Dry run: ${data.mapping.length} issues for ${data.workspace.urlKey}/${data.team.key}\n${JSON.stringify(data, null, 2)}\nSave and review --json output, then pass it with --plan and --apply.`;
}
