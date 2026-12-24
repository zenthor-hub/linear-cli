import { ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import {
  INITIATIVE_GET_QUERY,
  INITIATIVE_LIST_QUERY,
  INITIATIVE_PROJECTS_QUERY,
  type ListedProject,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { collectPages, pageOptions, type Options, type PageOptions } from "./paged.ts";
import { credentialOptions, singleMatch } from "./shared.ts";

type Initiative = Pick<
  ListedProject,
  "id" | "name" | "url" | "priority" | "healthUpdatedAt" | "targetDate" | "targetDateResolution"
> & {
  status: string;
  owner: { id: string; name: string } | null;
  health: string | null;
};

function discover(credentials: ExecuteOptions, page: PageOptions, name?: string) {
  const filter = name === undefined ? undefined : { name: { eq: name } };
  return collectPages<Initiative>(page, async (first, after) => {
    const { initiatives } = await executeGraphql<{ initiatives: Connection<Initiative> }>(
      INITIATIVE_LIST_QUERY,
      { first, after, filter },
      credentials,
    );
    if (name !== undefined && initiatives.nodes.some((node) => node.name !== name))
      throw new ConfigError("Initiative lookup returned a different name.");
    return initiatives;
  });
}

export async function listInitiatives(options: Options = {}) {
  const page = pageOptions(options);
  return discover(await credentialOptions(options.debug), page);
}

const missing = "Initiative not found or inaccessible.";

async function resolveInitiative(ref: string, credentials: ExecuteOptions) {
  if (!ref.trim()) throw new ConfigError("An initiative UUID or exact name is required.");
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ref)) {
    const { initiative } = await executeGraphql<{ initiative: Initiative | null }>(
      INITIATIVE_GET_QUERY,
      { id: ref },
      credentials,
    );
    if (!initiative || initiative.id.toLowerCase() !== ref.toLowerCase())
      throw new ConfigError(missing);
    return initiative;
  }
  const { nodes } = await discover(credentials, { limit: 2 }, ref);
  return singleMatch(nodes, missing, "Ambiguous initiative name. Use the initiative UUID.");
}

export async function getInitiative(ref: string, debug?: boolean) {
  return resolveInitiative(ref, await credentialOptions(debug));
}

export async function initiativeProjects(
  ref: string,
  options: Options & { includeSubInitiatives?: boolean } = {},
) {
  const page = pageOptions(options);
  const credentials = await credentialOptions(options.debug);
  const { id } = await resolveInitiative(ref, credentials);
  const includeSubInitiatives = options.includeSubInitiatives ?? false;
  type Page = { id: string; projects: Connection<ListedProject> };
  return collectPages<ListedProject>(page, async (first, after) => {
    const { initiative } = await executeGraphql<{ initiative: Page | null }>(
      INITIATIVE_PROJECTS_QUERY,
      { id, first, after, includeSubInitiatives },
      credentials,
    );
    if (!initiative || initiative.id !== id)
      throw new ConfigError("Initiative disappeared or changed identity.");
    return initiative.projects;
  });
}
