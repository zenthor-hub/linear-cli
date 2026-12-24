import type { Command } from "commander";

import type { Connection } from "../graphql/paginate.ts";
import { renderTable, successEnvelope } from "../output/format.ts";
import { globals, run } from "./shared.ts";

export function paged(command: Command) {
  return command
    .option("--limit <n>", "maximum rows (default 50)", Number)
    .option("--after <cursor>", "continue after pageInfo.endCursor");
}

export function showPage<T>(
  command: Command,
  operation: string,
  read: (debug?: boolean) => Promise<Connection<T>>,
  columns: string[],
  row: (node: T) => Record<string, unknown>,
  scope?: { heading: string; metadata: Record<string, boolean> },
) {
  const g = globals(command);
  return run(
    operation,
    g,
    () => read(g.debug),
    ({ nodes, pageInfo }) => {
      const more = pageInfo.hasNextPage ? `\nContinue with --after ${pageInfo.endCursor}` : "";
      const heading = scope ? `${scope.heading}\n` : "";
      return heading + renderTable(nodes.map(row), columns) + more;
    },
    (op, { nodes, pageInfo }) => ({ ...successEnvelope(op, nodes), ...scope?.metadata, pageInfo }),
  );
}
