import { expect, test } from "vitest";

import { updateIssue } from "../src/commands/issues.ts";
import { issueLookupResponse, issueNode, withMockGraphql } from "./fixtures.ts";

const labels = Array.from({ length: 51 }, (_, i) => ({
  id: `l${i}`,
  name: `Label ${i}`,
  color: "#ff0000",
  team: null,
}));
const labelIds = labels.map((label) => label.id);
const done = { hasNextPage: false, endCursor: null };
const available = { issueLabels: { nodes: labels, pageInfo: done } };
const first = { nodes: labels.slice(0, 50), pageInfo: { hasNextPage: true, endCursor: "c1" } };
const last = { nodes: labels.slice(50), pageInfo: done };
const issue = issueNode({ labelIds, labels: first });
const next = { issue: { id: issue.id, labelIds, labels: last } };

test("replacing with just page one previews and applies the removal on page two", async () => {
  const requested = labelIds.slice(0, 50);
  for (const apply of [false, true]) {
    await withMockGraphql(
      [
        issueLookupResponse(issue),
        available,
        next,
        { issueUpdate: { success: true, issue: issueNode() } },
      ],
      async (requests) => {
        const result = await updateIssue("STU-123", { label: requested, apply });
        expect(requests[0]?.variables.checkLabels).toBe(true);
        expect(requests[2]?.query).toContain("query IssueLabelPage");
        expect(requests[2]?.variables).toEqual({ id: issue.id, after: "c1" });
        expect(result.plannedChanges.labels).toEqual({
          from: labels.map((label) => label.name),
          to: first.nodes.map((label) => label.name),
        });
        expect(result.input).toEqual({ labelIds: [...requested].sort() });
        expect(result.applied).toBe(apply);
        expect(requests).toHaveLength(apply ? 4 : 3);
        if (apply) expect(requests[3]?.variables).toEqual({ id: issue.id, input: result.input });
      },
    );
  }
});

test("matching all pages by ID in a different order skips the write", async () => {
  await withMockGraphql([{ issue }, available, next], async (requests) => {
    const result = await updateIssue(issue.id, { label: [...labelIds].reverse(), apply: true });
    expect(requests[0]?.variables).toEqual({ id: issue.id, checkLabels: true });
    expect(result.input).toEqual({});
    expect(requests).toHaveLength(3);
  });
});

test.each([
  ["missing cursor", { ...first, pageInfo: { hasNextPage: true, endCursor: null } }],
  ["missing page info", { nodes: first.nodes }],
  ["early end", { ...first, pageInfo: done }],
  ["duplicate label", { ...first, nodes: [labels[0], labels[0]] }],
])("rejects %s before preview", async (_, page) => {
  await withMockGraphql(
    [issueLookupResponse(issueNode({ labelIds, labels: page })), available],
    async () => {
      await expect(updateIssue("STU-123", { label: ["l0"] })).rejects.toThrow(
        /Cannot verify all current issue labels/,
      );
    },
  );
});

test.each([
  ["repeated cursor", { labels: { nodes: labels.slice(49, 50), pageInfo: first.pageInfo } }],
  ["missing label", { labels: { nodes: [], pageInfo: done } }],
  ["changed membership", { labelIds: [...labelIds.slice(1), "other"] }],
  ["wrong issue", { id: "i2" }],
  ["missing name", { labels: { nodes: [{ id: "l49" }, labels[50]], pageInfo: done } }],
])("rejects %s on a later page before writing even unrelated changes", async (_, override) => {
  const initial = issueNode({ labelIds, labels: { ...first, nodes: labels.slice(0, 49) } });
  await withMockGraphql(
    [
      issueLookupResponse(initial),
      available,
      {
        issue: { ...next.issue, labels: { nodes: labels.slice(49), pageInfo: done }, ...override },
      },
    ],
    async (requests) => {
      await expect(
        updateIssue("STU-123", { title: "New", label: ["l0"], apply: true }),
      ).rejects.toThrow(/Cannot verify all current issue labels/);
      expect(requests).toHaveLength(3);
    },
  );
});

test("incremental and scalar edits do not fetch later label pages", async () => {
  await withMockGraphql([issueLookupResponse(issue), available, available], async (requests) => {
    const result = await updateIssue("STU-123", {
      title: "New",
      addLabel: ["l0"],
      removeLabel: ["l50"],
    });
    expect(requests[0]?.variables.checkLabels).toBeUndefined();
    expect(result.input).toEqual({ title: "New", addedLabelIds: ["l0"], removedLabelIds: ["l50"] });
    expect(requests).toHaveLength(3);
  });
});
