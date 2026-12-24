import { ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "./client.ts";

export interface Connection<TNode> {
  nodes: TNode[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

export interface FetchNodesOptions<TNode = unknown> {
  /** Maximum number of nodes to collect. Defaults to unlimited (bounded by page guard). */
  limit?: number;
  /** Maximum pages to request. Defaults to 1000. */
  maxPages?: number;
  /**
   * When set, only matching nodes are collected and count toward `limit`.
   * Non-matching nodes are skipped (useful for client-side filters).
   */
  match?: (node: TNode) => boolean;
  /**
   * When pagination stops because `maxPages` was hit while more data remains
   * and `limit` is not yet filled, throw a ConfigError with this message
   * (or a message built from the number of matches collected so far).
   */
  maxPagesExceededMessage?: string | ((collected: number) => string);
}

/**
 * Follow a relay-style connection until exhausted or `limit` is reached.
 *
 * The query must accept an `$after: String` variable and return a connection
 * (with `nodes` and `pageInfo`) that `extract` selects from the response.
 */
export async function fetchNodes<TNode, TData>(
  query: string,
  extract: (data: TData) => Connection<TNode>,
  options: ExecuteOptions,
  variables: Record<string, unknown> = {},
  fetchOptions: FetchNodesOptions<TNode> = {},
): Promise<TNode[]> {
  const limit = fetchOptions.limit;
  const maxPages = fetchOptions.maxPages ?? 1000;
  const match = fetchOptions.match;
  const all: TNode[] = [];
  const seen = new Set<string>();
  let after: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const data = await executeGraphql<TData>(query, { ...variables, after }, options);
    const connection = extract(data);
    for (const node of connection.nodes) {
      if (match && !match(node)) continue;
      all.push(node);
      if (limit !== undefined && all.length >= limit) {
        return all.slice(0, limit);
      }
    }
    const { pageInfo } = connection;
    if (pageInfo?.hasNextPage === false) return all;
    if (pageInfo?.hasNextPage !== true) throw new ConfigError("Invalid pagination metadata.");
    const { endCursor } = pageInfo;
    if (typeof endCursor !== "string" || !endCursor.trim()) {
      throw new ConfigError("Missing pagination cursor while more results remain.");
    }
    if (seen.has(endCursor)) {
      throw new ConfigError("Repeated pagination cursor while more results remain.");
    }
    seen.add(endCursor);
    after = endCursor;
  }

  const message = fetchOptions.maxPagesExceededMessage;
  throw new ConfigError(
    typeof message === "function"
      ? message(all.length)
      : (message ?? `Pagination reached the ${maxPages}-page cap while more results remain.`),
  );
}

/**
 * Follow a relay-style connection to completion.
 */
export async function fetchAllNodes<TNode, TData>(
  query: string,
  extract: (data: TData) => Connection<TNode>,
  options: ExecuteOptions,
  variables: Record<string, unknown> = {},
): Promise<TNode[]> {
  return fetchNodes(query, extract, options, variables);
}
