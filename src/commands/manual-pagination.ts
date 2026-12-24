import { ConfigError } from "../errors.ts";
import type { Connection } from "../graphql/paginate.ts";

export function checkCursor(cursor: unknown, seen: ReadonlySet<string | null>): string {
  if (typeof cursor !== "string" || !cursor.trim() || seen.has(cursor)) {
    throw new ConfigError("Invalid or repeated pagination cursor.");
  }
  return cursor;
}

// Validate even when this page fills the limit, since callers expose the continuation.
export function pageCursor(
  connection: Connection<unknown>,
  first: number,
  seen: Set<string | null>,
): string | null {
  if (!Array.isArray(connection?.nodes) || typeof connection.pageInfo?.hasNextPage !== "boolean") {
    throw new ConfigError("Invalid pagination metadata.");
  }
  if (connection.nodes.length > first) throw new ConfigError("Page exceeded requested size.");
  if (!connection.pageInfo.hasNextPage) return null;
  const cursor = checkCursor(connection.pageInfo.endCursor, seen);
  seen.add(cursor);
  return cursor;
}
