import { expect, test } from "vitest";

import { searchIssuePage } from "../src/commands/issues.ts";
import { listProjectDependencies } from "../src/commands/project-dependencies.ts";
import { listProjects } from "../src/commands/projects.ts";
import { ConfigError } from "../src/errors.ts";
import { issueNode, projectNode, projectsResponse, withMockGraphql } from "./fixtures.ts";

function more(endCursor: string, nodes: unknown[] = []) {
  return { nodes, pageInfo: { hasNextPage: true, endCursor } };
}

function candidate(inverseRelations: unknown) {
  return issueNode({ inverseRelations });
}

function issues(nodes: unknown[]) {
  return { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } };
}

test("search rejects a cycle back to the starting cursor even at the limit", async () => {
  await withMockGraphql(
    [{ searchIssues: more("b") }, { searchIssues: more("a", [issueNode()]) }],
    async () => {
      await expect(searchIssuePage({ query: "export", after: "a", limit: 1 })).rejects.toThrow(
        ConfigError,
      );
    },
  );
});

test("an incomplete blocker scan cannot establish that an issue is unblocked", async () => {
  await withMockGraphql(
    [
      issues([candidate(more("a"))]),
      { issue: { inverseRelations: more("b") } },
      { issue: { inverseRelations: more("a") } },
      issues([candidate({ nodes: [], pageInfo: {} })]),
      issues([candidate(more(" ", []))]),
    ],
    async () => {
      for (let i = 0; i < 3; i++) {
        await expect(searchIssuePage({ unblocked: true })).rejects.toThrow(ConfigError);
      }
    },
  );
});

test("enforces separate sizes for embedded and follow-up blocker pages", async () => {
  const edge = { type: "related" };
  await withMockGraphql(
    [
      issues([candidate(more("a", Array(11).fill(edge)))]),
      issues([candidate(more("b"))]),
      { issue: { inverseRelations: more("c", Array(51).fill(edge)) } },
    ],
    async () => {
      await expect(searchIssuePage({ unblocked: true })).rejects.toThrow(/exceeded requested size/);
      await expect(searchIssuePage({ unblocked: true })).rejects.toThrow(/exceeded requested size/);
    },
  );
});

test.each([undefined, " ", "prior", "last"])("rejects unsafe mid-page edge %s", async (cursor) => {
  const match = candidate({ nodes: [], pageInfo: { hasNextPage: false } });
  await withMockGraphql(
    [
      { issues: more("next") },
      {
        issues: {
          ...more("last", [match, match]),
          edges: cursor === undefined ? undefined : [{ cursor }, { cursor: "last" }],
        },
      },
    ],
    async () => {
      await expect(searchIssuePage({ unblocked: true, after: "prior", limit: 1 })).rejects.toThrow(
        ConfigError,
      );
    },
  );
});

test("rejects invalid metadata and oversized pages even when the limit is met", async () => {
  for (const page of [
    { nodes: [issueNode()] },
    { nodes: [issueNode()], pageInfo: { hasNextPage: 0 } },
    more("  ", [issueNode()]),
    more("valid", [issueNode(), issueNode()]),
  ]) {
    await withMockGraphql(
      [
        { issues: page },
        { projects: page },
        projectsResponse(),
        { project: { ...projectNode(), dependencies: page } },
      ],
      async () => {
        await expect(searchIssuePage({ limit: 1 })).rejects.toThrow(ConfigError);
        await expect(listProjects({ limit: 1 })).rejects.toThrow(ConfigError);
        await expect(listProjectDependencies("p1", { limit: 1 })).rejects.toThrow(ConfigError);
      },
    );
  }
});

test("resumes through empty and short pages and returns a usable continuation", async () => {
  const first = issueNode({ id: "first" });
  const second = issueNode({ id: "second" });
  await withMockGraphql(
    [{ issues: more("a") }, { issues: more("b", [first]) }, { issues: more("c", [second]) }],
    async (requests) => {
      const result = await searchIssuePage({ limit: 2 });
      expect(result.nodes.map(({ id }) => id)).toEqual(["first", "second"]);
      expect(result.pageInfo).toEqual({ hasNextPage: true, endCursor: "c" });
      expect(requests.map(({ variables }) => [variables.after, variables.first])).toEqual([
        [null, 2],
        ["a", 2],
        ["b", 1],
      ]);
    },
  );
});
