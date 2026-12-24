import { describe, expect, test, vi } from "vitest";

import {
  formatIssue,
  formatIssuesList,
  getIssue,
  searchIssuePage,
  searchIssues,
  type IssueSearchOptions,
} from "../src/commands/issues.ts";
import {
  cyclesResponse,
  issueLookupResponse,
  issueNode,
  labelsResponse,
  parentIssue,
  projectsResponse,
  stateDone,
  teamsResponse,
  withMockGraphql,
} from "./fixtures.ts";

function page<T>(nodes: T[], cursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: cursor !== null, endCursor: cursor } };
}

function link(identifier: string, type = "started", archivedAt: string | null = null) {
  return {
    type: "blocks",
    peer: { id: identifier, identifier, title: identifier, state: { type }, archivedAt },
  };
}

describe("issue search filters", () => {
  test.each(["issues", "searchIssues"])(
    "combines resolved and scalar filters for %s",
    async (key) => {
      const labels = labelsResponse();
      const text = key === "searchIssues";
      await withMockGraphql(
        [
          teamsResponse(),
          cyclesResponse(),
          {
            issueLabels: page([...labels.issueLabels.nodes, { id: "l2", name: "UI", team: null }]),
          },
          issueLookupResponse(issueNode(parentIssue)),
          projectsResponse(),
          { [key]: page([]) },
        ],
        async (requests) => {
          await searchIssues({
            query: text ? " export " : undefined,
            team: "STU",
            assignee: "unassigned",
            project: "Transcriptor",
            cycle: "active",
            priority: "none",
            label: ["Bug", "l2"],
            parent: "STU-993",
            includeComments: true,
            dueFrom: "2028-02-29",
            dueBefore: "2028-03-01",
            updatedSince: "2026-03-01",
            updatedBefore: "2026-03-03T02:00:00+02:00",
            includeArchived: true,
          });
          const request = requests.at(-1);
          expect(request?.variables).toMatchObject({
            first: 35,
            incoming: false,
            outgoing: false,
            includeArchived: true,
            filter: {
              team: { key: { eq: "STU" } },
              assignee: { null: true },
              project: { id: { eq: "p1" } },
              cycle: { id: { eq: "c1" } },
              parent: { id: { eq: "parent-1" } },
              priority: { eq: 0 },
              and: ["l1", "l2"].map((id) => ({ labels: { some: { id: { eq: id } } } })),
              dueDate: { gte: "2028-02-29", lt: "2028-03-01" },
              updatedAt: { gte: "2026-03-01T00:00:00.000Z", lt: "2026-03-03T00:00:00.000Z" },
            },
          });
          if (text)
            expect(request?.variables).toMatchObject({
              term: "export",
              teamId: "t1",
              includeComments: true,
            });
          expect(requests[2]?.variables.filter).toEqual({
            or: [{ team: { key: { eq: "STU" } } }, { team: { null: true } }],
          });
          expect(requests[3]?.variables.includeArchived).toBe(true);
        },
      );
    },
  );

  test.each(["issues", "searchIssues"])("reports creator and lifecycle for %s", async (key) => {
    const creator = { id: "u1", name: "Alex", email: "alex@example.com" };
    const delegate = { id: "u2", name: "Bot", email: "bot@example.com" };
    const completedAt = "2026-03-31T23:59:59.999Z";
    const node = issueNode({ creator, delegate, completedAt });
    const text = key === "searchIssues";
    await withMockGraphql(
      [text ? { users: page([creator]) } : { viewer: creator }, { [key]: page([node]) }],
      async (requests) => {
        const results = await searchIssues({
          query: text ? "export" : undefined,
          creator: text ? creator.email : "me",
          createdSince: "2026-01-01",
          createdBefore: "2026-02-01T01:00:00+02:00",
          completedSince: "2026-02-28T19:00:00-05:00",
          completedBefore: "2026-04-01",
        });
        expect(requests[0]?.query).toContain(text ? "users(" : "viewer");
        expect(requests[1]?.variables.filter).toEqual({
          creator: { id: { eq: creator.id } },
          createdAt: { gte: "2026-01-01T00:00:00.000Z", lt: "2026-01-31T23:00:00.000Z" },
          completedAt: { gte: "2026-03-01T00:00:00.000Z", lt: "2026-04-01T00:00:00.000Z" },
        });
        for (const field of [
          "creator",
          "delegate",
          "startedAt",
          "completedAt",
          "canceledAt",
          "archivedAt",
        ]) {
          expect(requests[1]?.query).toContain(field);
        }
        expect(results).toEqual([node]);
        const table = formatIssuesList(results);
        expect(table.columns).toEqual(
          expect.arrayContaining(["creator", "delegate", "completedAt"]),
        );
        expect(table.rows[0]).toMatchObject({
          creator: creator.email,
          delegate: delegate.email,
          completedAt: "2026-03-31",
        });
      },
    );
  });

  test("shows lifecycle and warns about incomplete lists without reusing nested cursors", async () => {
    const node = issueNode({
      completedAt: null,
      startedAt: "2026-01-02T03:04:05Z",
      creator: { email: "alex@example.com" },
      delegate: null,
      children: page([{ identifier: "STU-1" }], "nested-child"),
      labels: page([{ name: "Bug" }], "nested-label"),
    });
    await withMockGraphql([issueLookupResponse(node)], async (requests) => {
      const issue = await getIssue("STU-123");
      expect(requests[0]?.query).toContain("completedAt");
      expect(requests[0]?.query).toContain("delegate");
      expect(issue).toEqual(node);
      const output = formatIssue(issue);
      expect(output).toContain("Started: 2026-01-02T03:04:05Z");
      expect(output).toContain("Creator: alex@example.com");
      expect(output).toContain("Delegate: (none)");
      expect(output).not.toContain("Completed:");
      expect(output).toContain("Children incomplete");
      expect(output).toContain("issue search --parent STU-123 --json");
      expect(output).toContain("pageInfo.endCursor with --after");
      expect(output).toContain("Labels incomplete");
      expect(output).not.toContain("nested-");
      expect(formatIssue({ ...issue, children: page([]), labels: page([]) })).not.toContain(
        "incomplete",
      );
    });
  });

  test("cross-team search supports workflow types, no parent and no cycle", async () => {
    await withMockGraphql([issueLookupResponse()], async (requests) => {
      await searchIssues({
        stateType: ["Started", "unstarted"],
        parent: "none",
        cycle: "none",
        priority: "urgent",
      });
      expect(requests[0]?.variables.filter).toEqual({
        state: { type: { in: ["started", "unstarted"] } },
        parent: { null: true },
        cycle: { null: true },
        priority: { eq: 1 },
      });
    });
  });

  test("unscoped label names must resolve uniquely", async () => {
    await withMockGraphql(
      [
        {
          issueLabels: page([
            { id: "a", name: "Bug" },
            { id: "b", name: "bug" },
          ]),
        },
      ],
      async () => {
        await expect(searchIssues({ label: ["bug"] })).rejects.toThrow(/ambiguous/);
      },
    );
  });

  test.each([
    [{ state: "Done", stateType: ["started"] }, /--state-type/],
    [{ stateType: ["in progress"] }, /--state-type/],
    [{ priority: "5" }, /Priority/],
    [{ cycle: "next" }, /--team/],
    [{ blocked: true, unblocked: true }, /--unblocked/],
    [{ dueFrom: "2026-02-29" }, /--due-from/],
    [{ dueFrom: "2026-01-03", dueBefore: "2026-01-03" }, /--due-before/],
    [{ createdSince: "2026-02-29" }, /--created-since/],
    [
      { createdSince: "2026-03-01", createdBefore: "2026-03-01T02:00:00+02:00" },
      /--created-before/,
    ],
    [{ completedBefore: "2026-01-01T12:00:00" }, /--completed-before/],
    [{ completedSince: "2026-01-02", completedBefore: "2026-01-01" }, /--completed-since/],
    [{ updatedSince: "2026-01-01T12:00:00" }, /--updated-since/],
    [{ updatedSince: "2026-01-01", updatedBefore: "2025-12-01" }, /--updated-before/],
  ] satisfies [IssueSearchOptions, RegExp][])(
    "rejects invalid filters %j",
    async (options, error) => {
      await withMockGraphql([], async (requests) => {
        await expect(searchIssues(options)).rejects.toThrow(error);
        expect(requests).toHaveLength(0);
      });
    },
  );
});

describe("issue search dependencies and completeness", () => {
  test("reports both directions and follows each relation cursor independently", async () => {
    const issue = issueNode({
      inverseRelations: page([link("X-1", "completed"), { ...link("X-2"), type: "related" }], "in"),
      relations: page([link("X-3", "canceled")], "out"),
    });
    await withMockGraphql(
      [
        { searchIssues: page([issue]) },
        { issue: { inverseRelations: page([link("X-4")]) } },
        { issue: { relations: page([link("X-5")]) } },
      ],
      async (requests) => {
        const results = await searchIssues({
          query: "work",
          blocked: true,
          blocking: true,
          includeDependencies: true,
        });
        expect(requests[0]?.variables.filter).toEqual({
          hasBlockedByRelations: { eq: true },
          hasBlockingRelations: { eq: true },
        });
        expect(requests[0]?.query).toMatch(
          /inverseRelations\(first: 10\).*?\{\s*nodes \{ type peer: issue /s,
        );
        expect(requests[0]?.query).toContain("peer: relatedIssue");
        expect(requests.slice(1).map((r) => r.variables)).toEqual([
          { id: "i1", after: "in", incoming: true },
          { id: "i1", after: "out", incoming: false },
        ]);
        expect(results[0]?.dependencies).toEqual({
          blockedBy: [link("X-4").peer],
          blocks: [link("X-5").peer],
        });
        expect(results[0]).not.toHaveProperty("relations");
        expect(formatIssuesList(results).rows[0]).toMatchObject({
          blockedBy: "X-4",
          blocks: "X-5",
        });
      },
    );
  });

  test("unblocked ignores closed and archived blockers and keeps the result's own state", async () => {
    const blocked = issueNode({ inverseRelations: page([], "more") });
    const done = issueNode({
      id: "i2",
      state: stateDone,
      inverseRelations: page([
        link("X-1", "completed"),
        link("X-2", "canceled"),
        link("X-3", "duplicate"),
        link("X-4", "started", "2026-01-01"),
      ]),
    });
    await withMockGraphql(
      [
        { issues: page([blocked], "next") },
        { issue: { inverseRelations: page([link("X-5")]) } },
        { issues: page([done], "last") },
      ],
      async (requests) => {
        const result = await searchIssuePage({ unblocked: true, limit: 1, after: "prior" });
        expect(requests[0]?.variables).toMatchObject({
          first: 10,
          after: "prior",
          incoming: true,
          outgoing: false,
        });
        expect(requests[0]?.variables.filter).toBeUndefined();
        expect(requests[2]?.variables.after).toBe("next");
        expect(result.nodes.map((i) => i.id)).toEqual(["i2"]);
        expect(result.nodes[0]?.state.type).toBe("completed");
        expect(result.nodes[0]).not.toHaveProperty("dependencies");
        expect(result.pageInfo).toEqual({ hasNextPage: true, endCursor: "last" });
      },
    );
  });

  test.each(["issues", "searchIssues"])(
    "resumes %s from the last returned match within a page",
    async (key) => {
      const blocked = issueNode({ inverseRelations: page([link("X-1")]) });
      const first = issueNode({ id: "first", inverseRelations: page([]) });
      const second = issueNode({ id: "second", inverseRelations: page([]) });
      const options = { unblocked: true, limit: 1, query: key === "issues" ? undefined : "export" };
      await withMockGraphql(
        [
          {
            [key]: {
              ...page([blocked, first, second]),
              edges: [{ cursor: "a" }, { cursor: "b" }, { cursor: "c" }],
            },
          },
          { [key]: page([second]) },
        ],
        async (requests) => {
          const result = await searchIssuePage(options);
          expect(result.nodes.map((i) => i.id)).toEqual(["first"]);
          expect(result.pageInfo).toEqual({ hasNextPage: true, endCursor: "b" });
          const next = await searchIssuePage({
            ...options,
            after: result.pageInfo.endCursor ?? undefined,
          });
          expect(requests[0]?.query).toContain("edges { cursor }");
          expect(requests[1]?.variables.after).toBe("b");
          expect(next.nodes.map((i) => i.id)).toEqual(["second"]);
          expect(next.pageInfo.hasNextPage).toBe(false);
        },
      );
    },
  );

  test("blocking requires an open target, even if an incoming blocker exists", async () => {
    await withMockGraphql(
      [
        {
          issues: page([
            issueNode({
              inverseRelations: page([link("X-1")]),
              relations: page([link("X-2", "completed")]),
            }),
          ]),
        },
      ],
      async (requests) => {
        expect(await searchIssues({ blocking: true })).toEqual([]);
        expect(requests[0]?.variables).toMatchObject({ incoming: false, outgoing: true });
      },
    );
  });

  test("invalid relation pagination cannot silently classify a result as unblocked", async () => {
    await withMockGraphql(
      [
        {
          issues: page([
            issueNode({
              inverseRelations: { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } },
            }),
          ]),
        },
      ],
      async () => {
        await expect(searchIssues({ unblocked: true })).rejects.toThrow(/pagination cursor/);
      },
    );
  });

  test("CLI keeps data as an array, exposes nested truncation and resumes from a search cursor", async () => {
    const issue = issueNode({ children: page([], "children"), labels: page([], "labels") });
    await withMockGraphql([{ searchIssues: page([issue], "more") }], async (requests) => {
      const previous = process.argv;
      const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        process.argv = [
          "node",
          "linear",
          "issue",
          "search",
          "--query",
          "export",
          "--priority",
          "none",
          "--state-type",
          "started",
          "--after",
          "cursor",
          "--limit",
          "1",
          "--json",
        ];
        await import("../src/linear.ts");
        expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
          ok: true,
          operation: "issue.search",
          data: [issue],
          pageInfo: { hasNextPage: true, endCursor: "more" },
        });
        expect(requests[0]?.variables).toMatchObject({
          after: "cursor",
          first: 1,
          filter: { priority: { eq: 0 }, state: { type: { in: ["started"] } } },
        });
        expect(requests[0]?.query).toMatch(
          /children\(first: 50\).*pageInfo \{ hasNextPage endCursor \}/,
        );
        expect(requests[0]?.query).toMatch(
          /labels\(first: 50\).*pageInfo \{ hasNextPage endCursor \}/,
        );
      } finally {
        process.argv = previous;
        stdout.mockRestore();
      }
    });
  });
});
