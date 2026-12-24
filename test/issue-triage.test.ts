import { expect, test, vi } from "vitest";

import { searchFilters } from "../src/commands/issue-search.ts";
import { formatIssue, formatIssuesList, searchIssues } from "../src/commands/issues.ts";
import { issueNode, withMockGraphql } from "./fixtures.ts";

const delegateId = "9acdbb83-2f15-41aa-bac2-53667758e229";
const cutoff = "2026-12-24T11:00:00.000Z";

test.each(["issues", "searchIssues"])("filters and returns issue timing for %s", async (key) => {
  const timing = {
    startedTriageAt: cutoff,
    triagedAt: null,
    snoozedUntilAt: "2026-12-25T12:00:00Z",
    slaStartedAt: cutoff,
    slaMediumRiskAt: "2026-12-24T12:00:00Z",
    slaHighRiskAt: "2026-12-24T13:00:00Z",
    slaBreachesAt: "2026-12-24T14:00:00Z",
  };
  const page = (endCursor: string | null) => ({
    [key]: { nodes: [issueNode(timing)], pageInfo: { hasNextPage: !!endCursor, endCursor } },
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(cutoff));
    await withMockGraphql([page("next"), page(null)], async (requests) => {
      const results = await searchIssues({
        query: key === "issues" ? undefined : "export",
        assignee: "unassigned",
        delegateId,
        slaStatus: ["high-risk", "Breached"],
        snoozed: true,
      });
      expect(requests).toHaveLength(2);
      for (const { query, variables } of requests) {
        expect(variables.filter).toEqual({
          assignee: { null: true },
          delegate: { id: { eq: delegateId } },
          slaStatus: { in: ["HighRisk", "Breached"] },
          snoozedUntilAt: { gt: cutoff },
        });
        for (const field of Object.keys(timing)) expect(query).toContain(field);
        expect(query).not.toContain("slaStatus");
      }
      const [issue] = results;
      if (!issue) throw new Error("Missing result");
      expect(issue).toMatchObject(timing);
      expect(formatIssue(issue)).toContain("SLA deadline: " + timing.slaBreachesAt);
      expect(formatIssuesList(results).columns).toEqual(
        expect.arrayContaining(["snoozedUntilAt", "slaBreachesAt"]),
      );
      expect(formatIssuesList(results).rows[0]).toMatchObject({
        snoozedUntilAt: timing.snoozedUntilAt,
        slaBreachesAt: timing.slaBreachesAt,
      });
    });
  } finally {
    vi.useRealTimers();
  }
});

test("includes missing and expired snoozes alongside explicit workflow filters", () => {
  expect(searchFilters({ noDelegate: true, notSnoozed: true, stateType: ["triage"] })).toEqual({
    delegate: { null: true },
    state: { type: { in: ["triage"] } },
    or: [{ snoozedUntilAt: { null: true } }, { snoozedUntilAt: { lte: expect.any(String) } }],
  });
  expect(searchFilters({ hasDelegate: true })).toEqual({ delegate: { null: false } });
  expect(searchFilters({})).toEqual({});
});

test.each([
  { hasDelegate: true, noDelegate: true },
  { delegateId, noDelegate: true },
  { delegateId, hasDelegate: true },
  { delegateId: "me" },
  { slaStatus: ["unknown"] },
  { snoozed: true, notSnoozed: true },
])("rejects invalid filters before lookup %o", async (options) => {
  await withMockGraphql([], async (requests) => {
    await expect(searchIssues({ ...options, team: "STU" })).rejects.toThrow(/--/);
    expect(requests).toHaveLength(0);
  });
});
