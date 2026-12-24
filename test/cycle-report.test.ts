import { expect, test } from "vitest";

import {
  formatCycleReport,
  formatUnfinished,
  getCycle,
  reportCycle,
  unfinishedIssues,
} from "../src/commands/cycle-report.ts";
import { cyclesResponse, stateDone, teamNode, teamsResponse, withMockGraphql } from "./fixtures.ts";

const options = { team: "STU" };
const closed = {
  id: "c1",
  team: teamNode,
  number: 8,
  name: "Launch",
  completedAt: "2026-01-14T00:00:00Z",
};
const lookup = [teamsResponse(), cyclesResponse([closed])];
const issue = {
  id: "i1",
  identifier: "STU-1",
  title: "Export",
  state: stateDone,
  cycle: { id: "c2", number: 9 },
};
function page(endCursor: string | null, hasNextPage = true, nodes = [issue]) {
  return {
    cycle: {
      ...closed,
      uncompletedIssuesUponClose: { nodes, pageInfo: { hasNextPage, endCursor } },
    },
  };
}

test.each(["active", "NEXT", "launch", "8", "c1"])(
  "get resolves %s within the team",
  async (ref) => {
    const cycle = {
      ...closed,
      completedAt: null,
      isActive: ref === "active",
      isNext: ref === "NEXT",
      progress: 0.25,
    };
    await withMockGraphql(
      [teamsResponse(), cyclesResponse([cycle]), { cycle }],
      async (requests) => {
        expect(await getCycle(ref, options)).toEqual(cycle);
        expect(requests[1]?.variables.filter).toEqual({ team: { id: { eq: "t1" } } });
        expect(requests[2]?.variables).toEqual({ id: "c1" });
        expect(requests[2]?.query).not.toContain("scopeHistory");
      },
    );
  },
);

test("report keeps weighted progress independent of empty, zero or unequal point and count histories", async () => {
  const cycle = {
    ...closed,
    progress: 0.625,
    scopeHistory: [0, 8],
    completedScopeHistory: [0],
    inProgressScopeHistory: [],
    issueCountHistory: [2, 3, 4],
    completedIssueCountHistory: [1],
  };
  await withMockGraphql([...lookup, { cycle }], async () => {
    const data = await reportCycle("8", options);
    expect(data).toEqual(cycle);
    const output = formatCycleReport(data);
    expect(output).toContain("62.5%");
    expect(output).toMatch(/0 +0 +0 +- +2 +1/);
    expect(output).toMatch(/2 +- +- +- +4 +-/);
    expect(
      formatCycleReport({
        ...data,
        scopeHistory: [],
        completedScopeHistory: [],
        issueCountHistory: [],
        completedIssueCountHistory: [],
      }),
    ).toContain("(no rows)");
  });
});

test("unfinished requires actual closure even after the scheduled end", async () => {
  await withMockGraphql(
    [teamsResponse(), cyclesResponse([{ ...closed, isPast: true, completedAt: null }])],
    async (requests) => {
      await expect(unfinishedIssues("8", options)).rejects.toThrow(/closed cycle/);
      expect(requests).toHaveLength(2);
    },
  );
});

test("unfinished preserves current moved and completed issues and resumes exactly at the limit", async () => {
  const second = { ...issue, id: "i2", identifier: "STU-2" };
  await withMockGraphql([...lookup, page("b"), page("c", true, [second])], async (requests) => {
    const data = await unfinishedIssues("8", { ...options, limit: 2, after: "a" });
    expect(data.nodes).toEqual([issue, second]);
    expect(data.pageInfo).toEqual({ hasNextPage: true, endCursor: "c" });
    expect(requests.slice(2).map((r) => r.variables)).toEqual([
      { id: "c1", first: 2, after: "a" },
      { id: "c1", first: 1, after: "b" },
    ]);
    expect(requests[2]?.query).toContain("uncompletedIssuesUponClose");
    expect(formatUnfinished(data)).toMatch(/Current issue details:[\s\S]*Done +9[\s\S]*--after c/);
  });
  await withMockGraphql([...lookup, page(null, false, [])], async () => {
    expect((await unfinishedIssues("8", { ...options, after: "c" })).nodes).toEqual([]);
  });
});

test.each([{ id: "other" }, { team: { id: "other" } }, { completedAt: null }])(
  "rejects changed identity or closure %j",
  async (change) => {
    await withMockGraphql(
      [...lookup, page("b"), { cycle: { ...page(null, false).cycle, ...change } }],
      async () => {
        await expect(unfinishedIssues("8", options)).rejects.toThrow(/changed/);
      },
    );
  },
);

test.each([null, "a", "b"])("rejects missing or reused cursor %s even at limit", async (cursor) => {
  await withMockGraphql([...lookup, page("b"), page(cursor)], async () => {
    await expect(unfinishedIssues("8", { ...options, after: "a", limit: 2 })).rejects.toThrow(
      /cursor/,
    );
  });
});

test("rejects incomplete membership at the page cap", async () => {
  await withMockGraphql(
    [...lookup, ...Array.from({ length: 1000 }, (_, i) => page(String(i), true, []))],
    async () => {
      await expect(unfinishedIssues("8", options)).rejects.toThrow(/pagination limit/);
    },
  );
});
