import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  PROJECT_INCOMING_QUERY,
  PROJECT_OUTGOING_QUERY,
  type ProjectRelation,
} from "../graphql/documents.ts";
import type { Connection } from "../graphql/paginate.ts";
import { parsePositiveLimit } from "./issues.ts";
import { resolveProjectReference, type ProjectCommandOptions } from "./projects.ts";
import { credentialOptions } from "./shared.ts";

export interface DependencyOptions extends ProjectCommandOptions {
  incomingAfter?: string;
  outgoingAfter?: string;
}

type Page = {
  project: {
    id: string;
    archivedAt: string | null;
    dependencies: Connection<ProjectRelation>;
  } | null;
};

export async function listProjectDependencies(ref: string, options: DependencyOptions = {}) {
  const limit = parsePositiveLimit(options.limit) ?? 50;
  if (limit > 500) throw new ConfigError("Maximum limit is 500 per direction.");
  const includeArchived = options.includeArchived ?? false;
  const project = await resolveProjectReference(ref, options);
  const auth = await credentialOptions(options.debug);

  async function collect(query: string, after: string | null = null) {
    const nodes: ProjectRelation[] = [];
    const seen = new Set([after]);
    for (let page = 0; page < 100; page++) {
      const first = Math.min(50, limit - nodes.length);
      const data: Page = await executeGraphql<Page>(
        query,
        { id: project.id, first, after, includeArchived },
        auth,
      );
      if (data.project?.id !== project.id || (!includeArchived && data.project.archivedAt)) {
        throw new ConfigError("Project unavailable while reading dependencies.");
      }
      const { nodes: batch, pageInfo } = data.project.dependencies;
      if (batch.length > first) throw new ConfigError("Dependency page exceeded requested size.");
      nodes.push(...batch);
      if (!pageInfo.hasNextPage) return { nodes, pageInfo };
      after = pageInfo.endCursor;
      if (!after || seen.has(after)) throw new ConfigError("Invalid dependency pagination cursor.");
      if (nodes.length === limit) return { nodes, pageInfo };
      seen.add(after);
    }
    throw new ConfigError("Project dependencies exceeded the page limit.");
  }

  const incoming = await collect(PROJECT_INCOMING_QUERY, options.incomingAfter);
  const outgoing = await collect(PROJECT_OUTGOING_QUERY, options.outgoingAfter);
  return { project, incoming, outgoing };
}

function label(endpoint: { name: string; id: string; archivedAt: string | null }) {
  return `${endpoint.name} (${endpoint.id})${endpoint.archivedAt ? " [archived]" : ""}`;
}

export function formatProjectDependencies(
  data: Awaited<ReturnType<typeof listProjectDependencies>>,
) {
  const lines = [label(data.project)];
  for (const direction of ["incoming", "outgoing"] as const) {
    const { nodes, pageInfo } = data[direction];
    lines.push(`${direction} (${nodes.length})`);
    for (const edge of nodes) {
      const source = edge.projectMilestone ? " / " + label(edge.projectMilestone) : "";
      const target = edge.relatedProjectMilestone
        ? " / " + label(edge.relatedProjectMilestone)
        : "";
      lines.push(
        `${edge.id} type=${edge.type}${edge.archivedAt ? " [archived]" : ""}  ${label(edge.project)}${source} [${edge.anchorType}] → ${label(edge.relatedProject)}${target} [${edge.relatedAnchorType}]`,
      );
    }
    if (pageInfo.hasNextPage) lines.push(`More: --${direction}-after ${pageInfo.endCursor}`);
  }
  return lines.join("\n");
}
