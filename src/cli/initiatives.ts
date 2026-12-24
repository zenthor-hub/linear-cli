import type { Command } from "commander";

import { getInitiative, initiativeProjects, listInitiatives } from "../commands/initiatives.ts";
import type { Options } from "../commands/paged.ts";
import { renderTable } from "../output/format.ts";
import { paged, showPage } from "./paged.ts";
import { globals, run } from "./shared.ts";

const columns = [
  "id",
  "name",
  "status",
  "owner",
  "priority",
  "health",
  "targetDate",
  "targetDateResolution",
  "url",
];
function initiativeRow(item: Awaited<ReturnType<typeof getInitiative>>) {
  return { ...item, owner: item.owner?.name };
}

export function addInitiativeCommands(program: Command) {
  const initiative = program
    .command("initiative")
    .description("Read initiatives and their projects");
  paged(initiative.command("list").description("List visible initiatives")).action(function (
    this: Command,
    opts: Options,
  ) {
    return showPage(
      this,
      "initiative.list",
      (debug) => listInitiatives({ ...opts, debug }),
      columns,
      initiativeRow,
    );
  });
  initiative
    .command("get <initiative>")
    .description("Inspect an initiative by UUID or exact name")
    .action(function (this: Command, ref: string) {
      const g = globals(this);
      return run(
        "initiative.get",
        g,
        () => getInitiative(ref, g.debug),
        (item) => renderTable([initiativeRow(item)], columns),
      );
    });
  paged(
    initiative
      .command("projects <initiative>")
      .description("List direct projects by initiative UUID or exact name"),
  )
    .option("--include-sub-initiatives", "also include projects from sub-initiatives", false)
    .action(function (
      this: Command,
      ref: string,
      opts: Options & { includeSubInitiatives: boolean },
    ) {
      return showPage(
        this,
        "initiative.projects",
        (debug) => initiativeProjects(ref, { ...opts, debug }),
        [
          "id",
          "name",
          "status",
          "lead",
          "priority",
          "health",
          "startDate",
          "startDateResolution",
          "targetDate",
          "targetDateResolution",
          "url",
        ],
        (project) => ({ ...project, status: project.status.name, lead: project.lead?.name }),
        {
          heading: opts.includeSubInitiatives
            ? "Direct and sub-initiative projects"
            : "Direct projects only",
          metadata: { includeSubInitiatives: opts.includeSubInitiatives },
        },
      );
    });
}
