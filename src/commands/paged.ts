import { ConfigError } from "../errors.ts";
import type { Connection } from "../graphql/paginate.ts";
import { parsePositiveLimit } from "./issues.ts";

export type Options = { limit?: number; after?: string; debug?: boolean };

export function pageOptions(options: Options) {
  const limit = parsePositiveLimit(options.limit) ?? 50;
  if (options.after !== undefined && !options.after.trim())
    throw new ConfigError("--after cannot be empty.");
  return { limit, after: options.after };
}

export type PageOptions = { limit: number; after?: string };

export async function collectPages<T>(
  { limit, after: cursor }: PageOptions,
  read: (first: number, after: string | null) => Promise<Connection<T>>,
): Promise<Connection<T>> {
  let after = cursor ?? null;
  const seen = new Set([after]);
  const nodes: T[] = [];
  for (let page = 0; page < 1000; page++) {
    const first = Math.min(50, limit - nodes.length);
    const batch = await read(first, after);
    if (!Array.isArray(batch?.nodes) || typeof batch.pageInfo?.hasNextPage !== "boolean")
      throw new ConfigError("Invalid pagination metadata.");
    if (batch.nodes.length > first) throw new ConfigError("Result page exceeded requested size.");
    nodes.push(...batch.nodes);
    const { pageInfo } = batch;
    if (!pageInfo.hasNextPage) return { nodes, pageInfo };
    after = pageInfo.endCursor;
    if (typeof after !== "string" || !after.trim() || seen.has(after))
      throw new ConfigError("Invalid pagination cursor.");
    if (nodes.length === limit) return { nodes, pageInfo };
    seen.add(after);
  }
  throw new ConfigError("Pagination limit reached. Use a smaller --limit.");
}
