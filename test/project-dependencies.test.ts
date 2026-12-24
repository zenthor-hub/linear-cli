import { expect, test } from "vitest";

import {
  formatProjectDependencies,
  listProjectDependencies,
} from "../src/commands/project-dependencies.ts";
import { projectNode, projectsResponse, teamsResponse, withMockGraphql } from "./fixtures.ts";

const project = projectNode();
const other = projectNode({ id: "p2", name: "Mix" });
const incoming = {
  id: "r1",
  type: "custom",
  archivedAt: null,
  project: other,
  relatedProject: project,
  projectMilestone: { id: "m1", name: "Preview", archivedAt: null },
  relatedProjectMilestone: { id: "m2", name: "Launch", archivedAt: null },
  anchorType: "future",
  relatedAnchorType: "end",
};
const outgoing = {
  ...incoming,
  id: "r3",
  project,
  relatedProject: other,
  projectMilestone: null,
  relatedProjectMilestone: null,
};
function page(nodes: unknown[], endCursor: string | null = null, hasNextPage = !!endCursor) {
  return {
    project: {
      id: project.id,
      archivedAt: null,
      dependencies: { nodes, pageInfo: { hasNextPage, endCursor } },
    },
  };
}

test("resumes each direction independently without dropping edges at the limit", async () => {
  const next = { ...incoming, id: "r2" };
  await withMockGraphql(
    [
      teamsResponse(),
      projectsResponse(),
      page([incoming], "i1"),
      page([next], "i2"),
      page([], "o1"),
      page([outgoing]),
    ],
    async (requests) => {
      const data = await listProjectDependencies(project.name, {
        team: "STU",
        limit: 2,
        incomingAfter: "i0",
        outgoingAfter: "o0",
      });
      expect(requests[1]?.variables.filter).toEqual({
        accessibleTeams: { some: { id: { eq: "t1" } } },
      });
      expect(requests[2]?.query).toContain("inverseRelations(");
      expect(requests[4]?.query).toContain("dependencies: relations(");
      expect(requests.slice(2).map(({ variables: { after, first } }) => [after, first])).toEqual([
        ["i0", 2],
        ["i1", 1],
        ["o0", 2],
        ["o1", 2],
      ]);
      expect(data.incoming).toEqual({
        nodes: [incoming, next],
        pageInfo: { hasNextPage: true, endCursor: "i2" },
      });
      expect(data.outgoing.nodes).toEqual([outgoing]);
      const output = formatProjectDependencies(data);
      expect(output).toContain("Preview (m1) [future] → Transcriptor (p1) / Launch (m2) [end]");
      expect(output).toContain("--incoming-after i2");
      expect(output).not.toMatch(/block|--outgoing-after/i);
    },
  );
});

test("rejects ambiguous or archived names and permits explicit archived ID lookup", async () => {
  const archived = projectNode({
    id: "00000000-0000-0000-0000-000000000001",
    archivedAt: "2026-01-01",
  });
  await withMockGraphql(
    [projectsResponse([project, archived]), projectsResponse([archived])],
    async (requests) => {
      await expect(
        listProjectDependencies(project.name, { includeArchived: true }),
      ).rejects.toThrow(/ambiguous/);
      await expect(listProjectDependencies(project.name)).rejects.toThrow(/No project/);
      expect(requests).toHaveLength(2);
    },
  );
  const empty = { project: { ...archived, dependencies: page([]).project.dependencies } };
  await withMockGraphql([{ project: archived }, empty, empty], async (requests) => {
    const data = await listProjectDependencies(archived.id, { includeArchived: true });
    expect(data.incoming.nodes).toEqual([]);
    expect(data.outgoing.nodes).toEqual([]);
    expect(requests.slice(1).map((r) => r.variables)).toEqual(
      Array(2).fill({ id: archived.id, first: 50, includeArchived: true, after: null }),
    );
  });
});

test("fails closed on stalled cursors, unavailable projects and invalid limits", async () => {
  await withMockGraphql(
    [
      projectsResponse(),
      page([], null, true),
      projectsResponse(),
      page([], "same"),
      projectsResponse(),
      { project: null },
    ],
    async () => {
      for (const limit of [0, 501])
        await expect(listProjectDependencies(project.id, { limit })).rejects.toThrow(/limit/);
      await expect(listProjectDependencies(project.id)).rejects.toThrow(/cursor/);
      await expect(listProjectDependencies(project.id, { incomingAfter: "same" })).rejects.toThrow(
        /cursor/,
      );
      await expect(listProjectDependencies(project.id)).rejects.toThrow(/unavailable/);
    },
  );
});
