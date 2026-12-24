import type { Command } from "commander";

import { getView, listViews, viewResults } from "../commands/views.ts";
import type { Connection } from "../graphql/paginate.ts";
import { renderTable, successEnvelope } from "../output/format.ts";
import { globals, run } from "./shared.ts";

function paged(command: Command) {
  return command
    .option("--limit <n>", "maximum rows (default 50)", Number)
    .option("--after <cursor>", "continue after pageInfo.endCursor");
}

function showPage<T>(
  command: Command,
  operation: string,
  read: (debug?: boolean) => Promise<Connection<T>>,
  columns: string[],
  row: (node: T) => Record<string, unknown>,
) {
  const g = globals(command);
  return run(
    operation,
    g,
    () => read(g.debug),
    ({ nodes, pageInfo }) => {
      const more = pageInfo.hasNextPage ? `\nContinue with --after ${pageInfo.endCursor}` : "";
      return renderTable(nodes.map(row), columns) + more;
    },
    (op, { nodes, pageInfo }) => ({ ...successEnvelope(op, nodes), pageInfo }),
  );
}

type Options = { limit?: number; after?: string };
type View = Awaited<ReturnType<typeof getView>>;
const columns = ["id", "name", "modelName", "team", "shared", "owner"];
function viewRow(view: View) {
  return { ...view, team: view.team?.key, owner: view.owner.name };
}

export function addViewCommands(program: Command) {
  const view = program.command("view").description("Read saved custom views");
  paged(view.command("list").description("List visible custom views")).action(function (
    this: Command,
    opts: Options,
  ) {
    return showPage(this, "view.list", (debug) => listViews({ ...opts, debug }), columns, viewRow);
  });
  view
    .command("get <view>")
    .description("Inspect a view by UUID or exact name")
    .action(function (this: Command, ref: string) {
      const g = globals(this);
      return run(
        "view.get",
        g,
        () => getView(ref, g.debug),
        (data) => renderTable([viewRow(data)], [...columns, "description"]),
      );
    });
  for (const kind of ["issues", "projects"] as const) {
    paged(
      view.command(`${kind} <view>`).description(`List ${kind} matching a view UUID or exact name`),
    ).action(function (this: Command, ref: string, opts: Options) {
      return showPage(
        this,
        `view.${kind}`,
        (debug) => viewResults(kind, ref, { ...opts, debug }),
        kind === "issues"
          ? ["identifier", "title", "state", "url"]
          : ["id", "name", "status", "url"],
        (item) =>
          "identifier" in item
            ? { ...item, state: item.state.name }
            : { ...item, status: item.status.name },
      );
    });
  }
}
