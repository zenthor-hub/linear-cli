#!/usr/bin/env node
import { Command } from "commander";

import { addAuthCommands } from "./cli/auth.ts";
import { addDocCommands } from "./cli/docs.ts";
import { addInitiativeCommands } from "./cli/initiatives.ts";
import { addIssueActivity } from "./cli/issue-activity.ts";
import { addMilestoneCommands } from "./cli/milestones.ts";
import { addNotificationCommands } from "./cli/notifications.ts";
import { addGlobalOptions, collect, globals, run } from "./cli/shared.ts";
import { addViewCommands } from "./cli/views.ts";
import { DEFAULT_LINEAR_SCOPE } from "./commands/auth.ts";
import {
  batchCreateIssues,
  formatIssueBatch,
  type IssueBatchOptions,
} from "./commands/batch-create.ts";
import {
  batchUpdateIssues,
  formatBatchUpdate,
  type BatchUpdateOptions,
} from "./commands/batch-update.ts";
import {
  getCycle,
  reportCycle,
  unfinishedIssues,
  formatCycle,
  formatCycleReport,
  formatUnfinished,
} from "./commands/cycle-report.ts";
import { formatCyclesList, listCycles } from "./commands/cycles.ts";
import {
  formatIssueAttachments,
  getIssueForRead,
  listIssueAttachments,
} from "./commands/issue-links.ts";
import {
  archiveIssue,
  commentOnIssue,
  createIssue,
  createIssueRelation,
  deleteIssueRelation,
  formatCommentsList,
  formatIssue,
  formatIssuesList,
  formatRelationsList,
  formatStatesList,
  listIssueComments,
  listIssueRelations,
  listStates,
  searchIssuePage,
  unarchiveIssue,
  updateIssue,
  type IssueSearchFilters,
} from "./commands/issues.ts";
import { createLabel, formatLabelsList, listLabels } from "./commands/labels.ts";
import {
  formatProjectDependencies,
  listProjectDependencies,
  type DependencyOptions,
} from "./commands/project-dependencies.ts";
import {
  createProject,
  formatProject,
  formatProjectUpdatesList,
  formatProjectsList,
  getProject,
  listProjects,
  listProjectStatuses,
  listProjectUpdates,
  postProjectUpdate,
  updateProject,
  type ProjectCreateOptions,
  type ProjectListOptions,
  type ProjectUpdateOptions,
} from "./commands/projects.ts";
import { ConfigError } from "./errors.ts";
import { renderTable, successEnvelope } from "./output/format.ts";

const program = new Command();

addGlobalOptions(
  program.name("linear").description("Linear issue workflow CLI for agents and humans."),
);

addAuthCommands(program, { defaultScope: DEFAULT_LINEAR_SCOPE });

const issue = program.command("issue").description("Issue workflow commands");

issue
  .command("get")
  .description("Get an issue by identifier, UUID, Linear URL or Git branch")
  .argument("[issue]", "issue identifier, UUID or Linear issue URL")
  .option("--branch <name>", "look up a Git branch instead of supplying an issue")
  .action(async function (this: Command, ref: string | undefined, opts: { branch?: string }) {
    const g = globals(this);
    await run("issue.get", g, () => getIssueForRead(ref, { ...opts, debug: g.debug }), formatIssue);
  });

issue
  .command("attachments")
  .description("List issue attachments and linked GitHub pull requests")
  .argument("[issue]", "issue identifier, UUID or Linear issue URL")
  .option("--branch <name>", "look up a Git branch instead of supplying an issue")
  .option("--github-prs", "only show links to GitHub pull requests")
  .option("--limit <n>", "max matching attachments to return (default 50)", (v) => Number(v))
  .action(async function (
    this: Command,
    ref: string | undefined,
    opts: { branch?: string; githubPrs?: boolean; limit?: number },
  ) {
    const g = globals(this);
    await run(
      "issue.attachments",
      g,
      () => listIssueAttachments(ref, { ...opts, debug: g.debug }),
      formatIssueAttachments,
    );
  });

issue
  .command("search")
  .description("Search issues with structured filters and/or full-text query")
  .option("--team <team>", "team key, name, or ID")
  .option("--state <state>", "state name/type/ID; requires --team")
  .option("--assignee <user>", "assignee email/name/ID, me, or unassigned")
  .option("--has-delegate", "issues with a delegate")
  .option("--no-delegate", "issues without a delegate")
  .option("--delegate-id <uuid>", "exact delegate user ID")
  .option(
    "--sla-status <status>",
    "low-risk, medium-risk, high-risk, breached, completed, or failed (repeat for any)",
    collect,
    [],
  )
  .option("--snoozed", "issues with an active triage snooze")
  .option("--not-snoozed", "issues with no snooze or an expired triage snooze")
  .option("--project <project>", "project name or ID; scoped to --team when provided")
  .option(
    "--milestone <milestone>",
    "milestone name or ID within --project, or none for unassigned",
  )
  .option("--query <term>", "full-text search term (Linear searchIssues)")
  .option("--priority <priority>", "none, urgent, high, normal, low, or 0-4")
  .option("--label <label>", "require this label name/ID (repeat for all)", collect, [])
  .option("--cycle <cycle>", "name/number/ID/active/next with --team, or none")
  .option("--parent <issue>", "parent identifier/ID, or none for top-level issues")
  .option("--state-type <type>", "workflow type across teams (repeat for any)", collect, [])
  .option("--due-from <date>", "due on or after YYYY-MM-DD")
  .option("--due-before <date>", "due before YYYY-MM-DD")
  .option("--creator <user>", "creator email/name/ID or me")
  .option("--created-since <time>", "created at or after a UTC date or ISO timestamp with timezone")
  .option("--created-before <time>", "created before a UTC date or ISO timestamp with timezone")
  .option(
    "--completed-since <time>",
    "completed at or after a UTC date or ISO timestamp with timezone",
  )
  .option("--completed-before <time>", "completed before a UTC date or ISO timestamp with timezone")
  .option("--updated-since <time>", "updated at or after a UTC date or ISO timestamp")
  .option("--updated-before <time>", "updated before a UTC date or ISO timestamp")
  .option("--blocked", "has an open blocker")
  .option("--unblocked", "has no open blocker, regardless of workflow state")
  .option("--blocking", "blocks an open issue")
  .option("--include-dependencies", "show open blockers and issues blocked by each result")
  .option("--after <cursor>", "continue the same search after pageInfo.endCursor")
  .option("--include-archived", "include archived issues")
  .option("--include-comments", "include comment bodies in full-text search")
  .option("--limit <n>", "max results to return (default 50)", (v) => Number(v))
  .action(async function (
    this: Command,
    opts: IssueSearchFilters & {
      delegate?: boolean;
      team?: string;
      state?: string;
      assignee?: string;
      project?: string;
      milestone?: string;
      query?: string;
      includeArchived?: boolean;
      includeComments?: boolean;
      limit?: number;
    },
  ) {
    const g = globals(this);
    await run(
      "issue.search",
      g,
      () => searchIssuePage({ ...opts, noDelegate: opts.delegate === false, debug: g.debug }),
      ({ nodes, pageInfo }) => {
        const { rows, columns } = formatIssuesList(nodes);
        const more = pageInfo.hasNextPage
          ? `\nMore candidates available. Continue with --after ${pageInfo.endCursor}`
          : "";
        return renderTable(rows, columns) + more;
      },
      (operation, { nodes, pageInfo }) => ({ ...successEnvelope(operation, nodes), pageInfo }),
    );
  });

issue
  .command("update")
  .description("Update an issue (dry-run unless --apply)")
  .argument("<issue>", "issue identifier or UUID")
  .option("--title <title>", "new issue title")
  .option("--description <markdown>", "new markdown description")
  .option("--description-file <file>", "read markdown description from a file")
  .option("--state <state>", "new state name/type/ID")
  .option("--assignee <user>", "assignee email/name/ID, me, or unassigned")
  .option("--priority <priority>", "none, urgent, high, normal, low, or 0-4")
  .option("--parent <issue>", "parent issue identifier/ID, or none to clear")
  .option("--project <project>", "project name/ID, or none to clear")
  .option(
    "--milestone <milestone>",
    "milestone name or ID in the current or selected project, or none to clear",
  )
  .option("--cycle <cycle>", "cycle name/number/ID/active/next, or none to clear")
  .option("--due-date <date>", "due date YYYY-MM-DD, or none to clear")
  .option("--estimate <n>", "estimate points, or none to clear")
  .option("--team <team>", "move issue to another team (key/name/ID)")
  .option("--label <label>", "replace all labels by name/ID (repeatable)", collect, [])
  .option("--add-label <label>", "add label by name/ID (repeatable)", collect, [])
  .option("--remove-label <label>", "remove label by name/ID (repeatable)", collect, [])
  .option("--apply", "execute the update (dry-run by default)")
  .action(async function (
    this: Command,
    ref: string,
    opts: {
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
      label: string[];
      addLabel: string[];
      removeLabel: string[];
      apply?: boolean;
    },
  ) {
    const g = globals(this);
    await run(
      "issue.update",
      g,
      () =>
        updateIssue(ref, {
          ...opts,
          label: opts.label,
          addLabel: opts.addLabel,
          removeLabel: opts.removeLabel,
          debug: g.debug,
        }),
      (data) => {
        const changeCount = Object.keys(data.plannedChanges).length;
        if (changeCount === 0) return `No changes for ${data.issue.identifier}.`;
        if (!data.applied) {
          return `Dry run: would update ${data.issue.identifier} with input:\n${JSON.stringify(data.input, null, 2)}\nPlanned changes:\n${JSON.stringify(data.plannedChanges, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Updated ${data.result?.identifier ?? data.issue.identifier}`;
      },
    );
  });

addIssueActivity(issue);

issue
  .command("comment")
  .description("Comment on an issue (dry-run unless --apply)")
  .argument("<issue>", "issue identifier or UUID")
  .option("--reply-to <comment-id>", "reply to a root comment on this issue")
  .option("--body <markdown>", "comment body")
  .option("--body-file <file>", "read comment body from a file")
  .option("--apply", "create the comment (dry-run by default)")
  .action(async function (
    this: Command,
    ref: string,
    opts: { body?: string; bodyFile?: string; replyTo?: string; apply?: boolean },
  ) {
    const g = globals(this);
    await run(
      "issue.comment",
      g,
      () => commentOnIssue(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would comment on ${data.issue.identifier} with input:\n${JSON.stringify(data.input, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Commented on ${data.issue.identifier}: ${data.comment?.url}`;
      },
    );
  });

issue
  .command("comments")
  .description("List comments on an issue")
  .argument("<issue>", "issue identifier or UUID")
  .option("--limit <n>", "max comments to return (default 50)", (v) => Number(v))
  .action(async function (this: Command, ref: string, opts: { limit?: number }) {
    const g = globals(this);
    await run(
      "issue.comments",
      g,
      () => listIssueComments(ref, { ...opts, debug: g.debug }),
      (data) => {
        const { rows, columns } = formatCommentsList(data.comments);
        return `${data.issue.identifier} comments (${data.comments.length})\n${renderTable(rows, columns)}`;
      },
    );
  });

issue
  .command("create")
  .description("Create an issue (dry-run unless --apply)")
  .requiredOption("--team <team>", "team key, name, or ID")
  .requiredOption("--title <title>", "issue title")
  .option("--description <markdown>", "markdown description")
  .option("--description-file <file>", "read markdown description from a file")
  .option("--state <state>", "state name/type/ID")
  .option("--assignee <user>", "assignee email/name/ID, me, or unassigned")
  .option("--priority <priority>", "none, urgent, high, normal, low, or 0-4")
  .option("--project <project>", "project name or ID, scoped to --team")
  .option("--milestone <milestone>", "milestone name or ID within --project")
  .option("--cycle <cycle>", "cycle name/number/ID/active/next")
  .option("--due-date <date>", "due date YYYY-MM-DD")
  .option("--estimate <n>", "estimate points")
  .option("--parent <issue>", "parent issue identifier or ID")
  .option("--label <label>", "label name/ID (repeatable)", collect, [])
  .option("--apply", "create the issue (dry-run by default)")
  .action(async function (
    this: Command,
    opts: {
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
      label: string[];
      apply?: boolean;
    },
  ) {
    const g = globals(this);
    await run(
      "issue.create",
      g,
      () => createIssue({ ...opts, label: opts.label, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would create issue with input:\n${JSON.stringify(data.input, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Created ${data.result?.identifier}: ${data.result?.url}`;
      },
    );
  });

issue
  .command("batch-create")
  .description("Create 1–50 issues together (dry-run unless --plan and --apply)")
  .requiredOption("--file <file>", "JSON issue specification, or - for stdin")
  .option("--plan <file>", "reviewed JSON dry run to recheck or apply")
  .option("--apply", "create the issues in the reviewed plan")
  .action(async function (this: Command, opts: IssueBatchOptions) {
    const g = globals(this);
    await run(
      "issue.batch-create",
      g,
      () => batchCreateIssues({ ...opts, debug: g.debug }),
      formatIssueBatch,
    );
  });

issue
  .command("batch-update")
  .description("Update 1–50 explicit issues on one team (dry-run unless --plan and --apply)")
  .argument("<issues...>", "issue identifiers or UUIDs")
  .option("--priority <priority>", "none, urgent, high, normal, low, or 0-4")
  .option("--due-date <date>", "YYYY-MM-DD or none to clear")
  .option("--estimate <points>", "integer 0–64 or none to clear")
  .option("--assignee <user>", "me, name, email, ID or none to clear")
  .option("--cycle <cycle>", "active, next, name, number, ID or none to clear")
  .option("--add-label <label>", "add label by name/ID (repeatable)", collect, [])
  .option("--remove-label <label>", "remove label by name/ID (repeatable)", collect, [])
  .option("--plan <file>", "complete reviewed JSON dry run to recheck or apply")
  .option("--apply", "apply the reviewed changes")
  .action(async function (this: Command, refs: string[], opts: BatchUpdateOptions) {
    const g = globals(this);
    await run(
      "issue.batch-update",
      g,
      () => batchUpdateIssues(refs, { ...opts, debug: g.debug }),
      formatBatchUpdate,
    );
  });

issue
  .command("archive")
  .description("Archive an issue (dry-run unless --apply)")
  .argument("<issue>", "issue identifier or UUID")
  .option("--trash", "also trash the issue")
  .option("--apply", "execute the archive (dry-run by default)")
  .action(async function (this: Command, ref: string, opts: { trash?: boolean; apply?: boolean }) {
    const g = globals(this);
    await run(
      "issue.archive",
      g,
      () => archiveIssue(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would archive ${data.issue.identifier}${data.trash ? " (trash)" : ""}.\nRe-run with --apply to execute.`;
        }
        return `Archived ${data.issue.identifier}${data.trash ? " (trashed)" : ""}`;
      },
    );
  });

issue
  .command("unarchive")
  .description("Unarchive an issue (dry-run unless --apply)")
  .argument("<issue>", "issue identifier or UUID")
  .option("--apply", "execute the unarchive (dry-run by default)")
  .action(async function (this: Command, ref: string, opts: { apply?: boolean }) {
    const g = globals(this);
    await run(
      "issue.unarchive",
      g,
      () => unarchiveIssue(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would unarchive ${data.issue.identifier}.\nRe-run with --apply to execute.`;
        }
        return `Unarchived ${data.issue.identifier}`;
      },
    );
  });

const relation = issue.command("relation").description("Issue relation commands");

relation
  .command("list")
  .description("List relations for an issue")
  .argument("<issue>", "issue identifier or UUID")
  .action(async function (this: Command, ref: string) {
    const g = globals(this);
    await run(
      "issue.relation.list",
      g,
      () => listIssueRelations(ref, { debug: g.debug }),
      (data) => {
        const { rows, columns } = formatRelationsList(data.relations, data.inverseRelations);
        return `${data.issue.identifier} relations\n${renderTable(rows, columns)}`;
      },
    );
  });

relation
  .command("create")
  .description("Create an issue relation (dry-run unless --apply)")
  .argument("<issue>", "source issue identifier or UUID")
  .requiredOption("--type <type>", "blocks, duplicate, related, or similar")
  .requiredOption("--related <issue>", "related issue identifier or UUID")
  .option("--apply", "create the relation (dry-run by default)")
  .action(async function (
    this: Command,
    ref: string,
    opts: { type: string; related: string; apply?: boolean },
  ) {
    const g = globals(this);
    await run(
      "issue.relation.create",
      g,
      () => createIssueRelation(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would create relation ${data.issue.identifier} --${data.input.type}-> ${data.related.identifier}\nInput:\n${JSON.stringify(data.input, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Created relation ${data.relation?.id}: ${data.issue.identifier} --${data.relation?.type}-> ${data.related.identifier}`;
      },
    );
  });

relation
  .command("delete")
  .description("Delete an issue relation by ID (dry-run unless --apply)")
  .argument("<id>", "relation ID")
  .option("--apply", "delete the relation (dry-run by default)")
  .action(async function (this: Command, id: string, opts: { apply?: boolean }) {
    const g = globals(this);
    await run(
      "issue.relation.delete",
      g,
      () => deleteIssueRelation(id, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would delete relation ${data.id}.\nRe-run with --apply to execute.`;
        }
        return `Deleted relation ${data.id}`;
      },
    );
  });

program
  .command("states")
  .description("Workflow state discovery")
  .command("list")
  .description("List workflow states")
  .option("--team <team>", "team key, name, or ID")
  .action(async function (this: Command, opts: { team?: string }) {
    const g = globals(this);
    await run(
      "states.list",
      g,
      () => listStates({ team: opts.team, debug: g.debug }),
      (data) => {
        const { rows, columns } = formatStatesList(data);
        return renderTable(rows, columns);
      },
    );
  });

const labels = program.command("labels").description("Issue label discovery and create");

labels
  .command("list")
  .description("List issue labels")
  .option("--team <team>", "team key, name, or ID")
  .option("--include-workspace", "include workspace-level labels when --team is set")
  .action(async function (this: Command, opts: { team?: string; includeWorkspace?: boolean }) {
    const g = globals(this);
    await run(
      "labels.list",
      g,
      () =>
        listLabels({ team: opts.team, includeWorkspace: opts.includeWorkspace, debug: g.debug }),
      (data) => {
        const { rows, columns } = formatLabelsList(data);
        return renderTable(rows, columns);
      },
    );
  });

labels
  .command("create")
  .description("Create an issue label (dry-run unless --apply)")
  .requiredOption("--name <name>", "label name")
  .option("--color <hex>", "hex color (e.g. #0ea5e9)")
  .option("--description <text>", "label description")
  .option("--team <team>", "team key/name/ID for a team-scoped label (omit for workspace)")
  .option("--parent <label>", "parent label group name or ID")
  .option(
    "--replace-team-labels",
    "when creating a workspace label, replace same-named team labels",
  )
  .option("--apply", "create the label (dry-run by default)")
  .action(async function (
    this: Command,
    opts: {
      name: string;
      color?: string;
      description?: string;
      team?: string;
      parent?: string;
      replaceTeamLabels?: boolean;
      apply?: boolean;
    },
  ) {
    const g = globals(this);
    await run(
      "labels.create",
      g,
      () =>
        createLabel({
          name: opts.name,
          color: opts.color,
          description: opts.description,
          team: opts.team,
          parent: opts.parent,
          replaceTeamLabels: opts.replaceTeamLabels,
          apply: opts.apply,
          debug: g.debug,
        }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would create label with input:\n${JSON.stringify(data.input, null, 2)}${data.replaceTeamLabels ? "\nreplaceTeamLabels: true" : ""}\nRe-run with --apply to execute.`;
        }
        const label = data.result;
        const scope = label?.team?.key ?? "(workspace)";
        return `Created label ${label?.name} (${label?.id}) scope=${scope} color=${label?.color ?? ""}`;
      },
    );
  });

const project = program.command("project").description("Find, create, and update projects");

addMilestoneCommands(project);

project
  .command("statuses")
  .description("List available project statuses")
  .option("--include-archived", "include archived statuses")
  .action(async function (this: Command, opts: { includeArchived?: boolean }) {
    const g = globals(this);
    await run(
      "project.statuses",
      g,
      () => listProjectStatuses({ ...opts, debug: g.debug }),
      (statuses) =>
        renderTable(
          statuses.map((status) => ({ ...status })),
          ["name", "type", "id", "archivedAt"],
        ),
    );
  });

project
  .command("list")
  .description("List projects")
  .option("--team <team>", "filter to projects accessible by team key/name/ID")
  .option("--name <text>", "match part of the name, ignoring case")
  .option("--lead <user>", "lead email, name, ID or me")
  .option("--status <status>", "unique status name, type or ID (use project statuses for IDs)")
  .option("--health <health>", "onTrack, atRisk, offTrack, outdated or noUpdate")
  .option("--priority <priority>", "priority label or 0-4")
  .option("--start-from <date>", "start on or after YYYY-MM-DD")
  .option("--start-to <date>", "start on or before YYYY-MM-DD")
  .option("--target-from <date>", "target on or after YYYY-MM-DD")
  .option("--target-to <date>", "target on or before YYYY-MM-DD")
  .option("--violated-dependencies", "only projects with violated dependencies")
  .option("--include-archived", "include archived projects")
  .option("--limit <n>", "max projects to return", (v) => Number(v))
  .option("--after <cursor>", "continue the same list after pageInfo.endCursor")
  .action(async function (this: Command, opts: ProjectListOptions) {
    const g = globals(this);
    await run(
      "project.list",
      g,
      () => listProjects({ ...opts, debug: g.debug }),
      ({ nodes, pageInfo }) => {
        const { rows, columns } = formatProjectsList(nodes);
        const more = pageInfo.hasNextPage
          ? `\nMore projects available. Continue with --after ${pageInfo.endCursor}`
          : "";
        return renderTable(rows, columns) + more;
      },
      (operation, { nodes, pageInfo }) => ({ ...successEnvelope(operation, nodes), pageInfo }),
    );
  });

project
  .command("get")
  .description("Get a project by name or ID")
  .argument("<project>", "project name or ID")
  .option("--team <team>", "disambiguate by team key/name/ID")
  .action(async function (this: Command, ref: string, opts: { team?: string }) {
    const g = globals(this);
    await run(
      "project.get",
      g,
      () => getProject(ref, { team: opts.team, debug: g.debug }),
      formatProject,
    );
  });

project
  .command("create")
  .description("Create a project for one team (dry-run unless --apply)")
  .requiredOption("--team <team>", "team key, name, or ID")
  .requiredOption("--name <name>", "project name")
  .option("--lead <user>", "project lead email/name/ID or me")
  .option("--description <text>", "short project description (max 255 Unicode characters)")
  .option("--description-file <file>", "read the short project description from a file")
  .option("--content <markdown>", "full project overview in Markdown")
  .option("--content-file <file>", "read the full overview from a file or - for stdin")
  .option("--status <status>", "project status name, type, or ID")
  .option("--priority <priority>", "none, urgent, high, medium (normal), low, or 0-4")
  .option("--apply", "create the project (dry-run by default)")
  .action(async function (this: Command, opts: ProjectCreateOptions) {
    const g = globals(this);
    await run(
      "project.create",
      g,
      () => createProject({ ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would create a project for ${data.team.key} with input:\n${JSON.stringify(data.input, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Created ${data.result.name} (${data.result.id}) -> ${data.result.url}`;
      },
    );
  });

project
  .command("update")
  .description("Update a project (dry-run unless --apply)")
  .argument("<project>", "project name or ID")
  .option("--description <text>", "new short project description (max 255 Unicode characters)")
  .option("--description-file <file>", "read the new short project description from a file")
  .option("--name <name>", "new project name")
  .option("--lead <user>", "project lead email/name/ID, me, or none to clear")
  .option(
    "--expect-updated-at <timestamp>",
    "reviewed project updatedAt, required to apply overview changes",
  )
  .option("--content <markdown>", "full project overview in Markdown")
  .option("--content-file <file>", "read the full overview from a file or - for stdin")
  .option("--status <status>", "project status name, type, or ID")
  .option("--priority <priority>", "none, urgent, high, medium (normal), low, or 0-4")
  .option("--start-date <date>", "start date YYYY-MM-DD, or none to clear")
  .option("--target-date <date>", "target date YYYY-MM-DD, or none to clear")
  .option("--team <team>", "disambiguate the project by team key/name/ID")
  .option("--apply", "execute the update (dry-run by default)")
  .action(async function (this: Command, ref: string, opts: ProjectUpdateOptions) {
    const g = globals(this);
    await run(
      "project.update",
      g,
      () => updateProject(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          if (Object.keys(data.input).length === 0) {
            return `No changes for project ${data.project.name} (${data.project.id}).`;
          }
          if (data.contentChange) {
            return `Dry run: would update project ${data.project.name} (${data.project.id})\n${JSON.stringify(data.plannedChanges, null, 2)}\n${data.contentChange.diff}\nRe-run with --apply --expect-updated-at ${data.readUpdatedAt} to execute.`;
          }
          return `Dry run: would update project ${data.project.name} (${data.project.id}) with input:\n${JSON.stringify(data.input, null, 2)}\nPlanned changes:\n${JSON.stringify(data.plannedChanges, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Updated ${data.result?.name ?? data.project.name} (${data.result?.id ?? data.project.id}) -> ${data.result?.url ?? data.project.url}`;
      },
    );
  });

project
  .command("post-update")
  .description("Post a project status update (dry-run unless --apply)")
  .argument("<project>", "project name or ID")
  .option("--body <markdown>", "project status-update body (not the project description)")
  .option("--body-file <file>", "read the project status-update body from a file")
  .requiredOption("--health <health>", "onTrack, atRisk, or offTrack")
  .option("--team <team>", "disambiguate the project by team key/name/ID")
  .option("--apply", "create the project update (dry-run by default)")
  .action(async function (
    this: Command,
    ref: string,
    opts: { body?: string; bodyFile?: string; health: string; team?: string; apply?: boolean },
  ) {
    const g = globals(this);
    await run(
      "project.post-update",
      g,
      () => postProjectUpdate(ref, { ...opts, debug: g.debug }),
      (data) => {
        if (!data.applied) {
          return `Dry run: would post update to ${data.project.name} (${data.project.id}) with input:\n${JSON.stringify(data.input, null, 2)}\nPlanned changes:\n${JSON.stringify(data.plannedChanges, null, 2)}\nRe-run with --apply to execute.`;
        }
        return `Posted project update ${data.result?.id ?? "(unknown)"} -> ${data.result?.url ?? "(no URL)"}`;
      },
    );
  });

project
  .command("updates")
  .description("List recent updates for a project")
  .argument("<project>", "project name or ID")
  .option("--team <team>", "disambiguate the project by team key/name/ID")
  .option("--limit <n>", "max updates to return (default 50)", (v) => Number(v))
  .action(async function (this: Command, ref: string, opts: { team?: string; limit?: number }) {
    const g = globals(this);
    await run(
      "project.updates",
      g,
      () => listProjectUpdates(ref, { ...opts, debug: g.debug }),
      (data) => {
        const { rows, columns } = formatProjectUpdatesList(data.updates);
        return `${data.project.name} updates (${data.updates.length})\n${renderTable(rows, columns)}`;
      },
    );
  });

project
  .command("dependencies")
  .description("Inspect incoming and outgoing project relations")
  .argument("<project>", "project name or ID")
  .option("--team <team>", "disambiguate the project by team key/name/ID")
  .option("--include-archived", "include archived projects and relations")
  .option("--limit <n>", "max relations per direction (default 50, maximum 500)", Number)
  .option("--incoming-after <cursor>", "resume incoming relations")
  .option("--outgoing-after <cursor>", "resume outgoing relations")
  .action(async function (this: Command, ref: string, opts: DependencyOptions) {
    const g = globals(this);
    await run(
      "project.dependencies",
      g,
      () => listProjectDependencies(ref, { ...opts, debug: g.debug }),
      formatProjectDependencies,
    );
  });

const cycle = program.command("cycle").description("Cycle discovery and reporting");

cycle
  .command("list")
  .description("List cycles for a team")
  .requiredOption("--team <team>", "team key, name, or ID")
  .option("--only <filter>", "active, next, past, or future")
  .option("--include-archived", "include archived cycles")
  .option("--limit <n>", "max cycles to return", (v) => Number(v))
  .action(async function (
    this: Command,
    opts: {
      team: string;
      only?: string;
      includeArchived?: boolean;
      limit?: number;
    },
  ) {
    const g = globals(this);
    await run(
      "cycle.list",
      g,
      () => {
        const only = opts.only?.toLowerCase();
        if (only && !["active", "next", "past", "future"].includes(only)) {
          throw new ConfigError("--only must be one of active, next, past, future");
        }
        return listCycles({
          team: opts.team,
          only: only as "active" | "next" | "past" | "future" | undefined,
          includeArchived: opts.includeArchived,
          limit: opts.limit,
          debug: g.debug,
        });
      },
      (data) => {
        const { rows, columns } = formatCyclesList(data);
        return renderTable(rows, columns);
      },
    );
  });

cycle
  .command("get <ref>")
  .description("Show cycle details and current weighted progress")
  .requiredOption("--team <team>", "team key, name, or ID")
  .action(async function (this: Command, ref: string, opts: { team: string }) {
    const g = globals(this);
    await run("cycle.get", g, () => getCycle(ref, { ...opts, debug: g.debug }), formatCycle);
  });

cycle
  .command("report <ref>")
  .description("Show daily cycle point and issue histories")
  .requiredOption("--team <team>", "team key, name, or ID")
  .action(async function (this: Command, ref: string, opts: { team: string }) {
    const g = globals(this);
    await run(
      "cycle.report",
      g,
      () => reportCycle(ref, { ...opts, debug: g.debug }),
      formatCycleReport,
    );
  });

cycle
  .command("unfinished <ref>")
  .description("List current details of issues unfinished at cycle close")
  .requiredOption("--team <team>", "team key, name, or ID")
  .option("--limit <n>", "max issues to return (default 50)", Number)
  .option("--after <cursor>", "continue the same cycle after pageInfo.endCursor")
  .action(async function (
    this: Command,
    ref: string,
    opts: { team: string; limit?: number; after?: string },
  ) {
    const g = globals(this);
    await run(
      "cycle.unfinished",
      g,
      () => unfinishedIssues(ref, { ...opts, debug: g.debug }),
      formatUnfinished,
      (operation, { nodes, pageInfo, cycle }) => ({
        ...successEnvelope(operation, nodes),
        pageInfo,
        cycle,
      }),
    );
  });

addNotificationCommands(program);
addDocCommands(program);
addViewCommands(program);
addInitiativeCommands(program);

await program.parseAsync(process.argv);
