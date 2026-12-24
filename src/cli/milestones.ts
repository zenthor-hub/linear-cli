import type { Command } from "commander";

import {
  createMilestone,
  listMilestones,
  updateMilestone,
  type MilestoneListOptions,
  type MilestoneWriteOptions,
} from "../commands/milestones.ts";
import { renderTable } from "../output/format.ts";
import { globals, run } from "./shared.ts";

function formatWrite(data: Awaited<ReturnType<typeof updateMilestone>>) {
  if (data.applied)
    return `Saved milestone ${data.result.name} (${data.result.id}) in ${data.project.name}.`;
  if (!Object.keys(data.input).length) return `No changes for milestone ${data.milestone?.name}.`;
  const target = data.milestone
    ? `update ${data.milestone.name} (${data.milestone.id})`
    : "create a milestone";
  return `Dry run: would ${target} in ${data.project.name} (${data.project.id}) with input:\n${JSON.stringify(data.input, null, 2)}\nRe-run with --apply to execute.`;
}

export function addMilestoneCommands(project: Command) {
  const milestone = project.command("milestone").description("Manage project milestones");
  function scoped(command: string) {
    return milestone
      .command(command)
      .requiredOption("--project <project>", "project name or ID")
      .option("--team <team>", "disambiguate by team key/name/ID");
  }

  scoped("list")
    .description("List milestones for a project")
    .option("--include-archived", "include archived projects and milestones")
    .option("--limit <n>", "maximum results (default 50)", Number)
    .action(async function (this: Command, opts: MilestoneListOptions) {
      const g = globals(this);
      await run(
        "project.milestone.list",
        g,
        () => listMilestones({ ...opts, debug: g.debug }),
        ({ project, milestones }) => {
          const rows = milestones.map((m) => ({ ...m, archived: m.archivedAt ? "yes" : "" }));
          return `${project.name} milestones\n${renderTable(rows, ["name", "status", "progress", "targetDate", "archived", "id"])}`;
        },
      );
    });

  function write(command: string) {
    return scoped(command)
      .option("--description <markdown>", "milestone description")
      .option("--description-file <file>", "read Markdown from a file or - for stdin")
      .option("--target-date <date>", "target date YYYY-MM-DD, or none to clear on update")
      .option("--apply", "execute the write (dry-run by default)");
  }

  write("create")
    .description("Create a milestone")
    .requiredOption("--name <name>", "milestone name")
    .action(async function (this: Command, opts: MilestoneWriteOptions & { name: string }) {
      const g = globals(this);
      await run(
        "project.milestone.create",
        g,
        () => createMilestone({ ...opts, debug: g.debug }),
        formatWrite,
      );
    });

  write("update")
    .description("Update a milestone by name or ID")
    .argument("<milestone>", "milestone name or ID")
    .option("--name <name>", "new milestone name")
    .action(async function (this: Command, ref: string, opts: MilestoneWriteOptions) {
      const g = globals(this);
      await run(
        "project.milestone.update",
        g,
        () => updateMilestone(ref, { ...opts, debug: g.debug }),
        formatWrite,
      );
    });
}
