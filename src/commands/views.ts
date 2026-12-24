import { ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import {
  VIEW_GET_QUERY,
  VIEW_ISSUES_QUERY,
  VIEW_LIST_QUERY,
  VIEW_PROJECTS_QUERY,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { parsePositiveLimit } from "./issues.ts";
import { credentialOptions, singleMatch } from "./shared.ts";

type View = {
  id: string;
  name: string;
  modelName: string;
  shared: boolean;
  description: string | null;
  team: { id: string; key: string } | null;
  owner: { id: string; name: string };
};
type Result = { id: string; url: string } & (
  | { identifier: string; title: string; state: { name: string } }
  | { name: string; status: { name: string } }
);
type Options = { limit?: number; after?: string; debug?: boolean };

function pageOptions(options: Options) {
  const limit = parsePositiveLimit(options.limit) ?? 50;
  if (options.after !== undefined && !options.after.trim())
    throw new ConfigError("--after cannot be empty.");
  return { limit, after: options.after };
}

type PageOptions = { limit: number; after?: string };

async function collectPages<T>(
  { limit, after: cursor }: PageOptions,
  read: (first: number, after: string | null) => Promise<Connection<T>>,
): Promise<Connection<T>> {
  let after = cursor ?? null;
  const seen = new Set([after]);
  const nodes: T[] = [];
  for (let page = 0; page < 1000; page++) {
    const first = Math.min(50, limit - nodes.length);
    const batch = await read(first, after);
    if (batch.nodes.length > first) throw new ConfigError("View page exceeded requested size.");
    nodes.push(...batch.nodes);
    const { pageInfo } = batch;
    if (typeof pageInfo?.hasNextPage !== "boolean")
      throw new ConfigError("Invalid view pagination metadata.");
    if (!pageInfo.hasNextPage) return { nodes, pageInfo };
    after = pageInfo.endCursor;
    if (!after?.trim() || seen.has(after)) throw new ConfigError("Invalid view pagination cursor.");
    if (nodes.length === limit) return { nodes, pageInfo };
    seen.add(after);
  }
  throw new ConfigError("View pagination limit reached. Use a smaller --limit.");
}

function discover(credentials: ExecuteOptions, options: PageOptions, name?: string) {
  const filter = name === undefined ? undefined : { name: { eq: name } };
  return collectPages<View>(options, async (first, after) => {
    const data = await executeGraphql<{ customViews: Connection<View> }>(
      VIEW_LIST_QUERY,
      { first, after, filter },
      credentials,
    );
    return data.customViews;
  });
}

export async function listViews(options: Options = {}) {
  const page = pageOptions(options);
  return discover(await credentialOptions(options.debug), page);
}

async function resolveView(ref: string, credentials: ExecuteOptions) {
  const missing = "View not found or inaccessible.";
  if (!ref.trim()) throw new ConfigError("A view ID or exact name is required.");
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ref)) {
    const { customView } = await executeGraphql<{ customView: View | null }>(
      VIEW_GET_QUERY,
      { id: ref },
      credentials,
    );
    if (!customView || customView.id.toLowerCase() !== ref.toLowerCase())
      throw new ConfigError(missing);
    return customView;
  }
  const { nodes } = await discover(credentials, { limit: 2 }, ref);
  return singleMatch(
    nodes.filter((view) => view.name === ref),
    missing,
    "Ambiguous view name. Use the view ID.",
  );
}

export async function getView(ref: string, debug?: boolean) {
  return resolveView(ref, await credentialOptions(debug));
}

export async function viewResults(kind: "issues" | "projects", ref: string, options: Options = {}) {
  const page = pageOptions(options);
  const credentials = await credentialOptions(options.debug);
  const view = await resolveView(ref, credentials);
  const expected = kind === "issues" ? "Issue" : "Project";
  const query = kind === "issues" ? VIEW_ISSUES_QUERY : VIEW_PROJECTS_QUERY;
  if (view.modelName !== expected)
    throw new ConfigError(`View targets ${view.modelName}. Expected ${expected}.`);
  type Page = Pick<View, "id" | "modelName"> & Record<typeof kind, Connection<Result>>;
  return collectPages<Result>(page, async (first, after) => {
    const { customView } = await executeGraphql<{ customView: Page | null }>(
      query,
      { id: view.id, first, after },
      credentials,
    );
    if (customView?.id !== view.id || customView.modelName !== expected)
      throw new ConfigError("View disappeared or changed type. Resolve it again.");
    return customView[kind];
  });
}
