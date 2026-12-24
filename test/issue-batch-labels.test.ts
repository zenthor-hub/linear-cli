import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { batchUpdateIssues } from "../src/commands/batch-update.ts";
import { successEnvelope } from "../src/output/format.ts";
import { withMockGraphql } from "./fixtures.ts";

const team = { id: "team", key: "STU" };
const one = {
  id: "00000000-0000-4000-8000-000000000001",
  identifier: "STU-1",
  team,
  updatedAt: "2026-01-01T00:00:00Z",
  archivedAt: null,
  trashed: false,
  priority: 2,
  estimate: 0,
  assignee: null,
  cycle: null,
  dueDate: null,
  labelIds: ["old", "keep"],
};
const two = {
  ...one,
  priority: 1,
  id: "00000000-0000-4000-8000-000000000002",
  identifier: "STU-2",
  labelIds: ["new", "keep"],
};
const refs = [one.identifier, two.identifier];
const snapshot = (...nodes: unknown[]) => ({
  viewer: { id: "viewer" },
  organization: { id: "org", urlKey: "studio" },
  issues: { pageInfo: { hasNextPage: false }, nodes },
});
const label = {
  id: "new",
  name: "Ready",
  team,
  parent: null,
  isGroup: false,
  groupType: null,
  inheritedFrom: null,
};
const old = { ...label, id: "old", name: "Blocked", team: null };
const keep = { ...label, id: "keep", name: "Keep" };
const group = { ...label, id: "group", name: "Stage", isGroup: true };
const child = { ...label, parent: { id: group.id } };
const sibling = { ...old, team, parent: child.parent };
const page = (nodes: unknown[], endCursor: string | null = null) => ({
  issueLabels: { nodes, pageInfo: { hasNextPage: Boolean(endCursor), endCursor } },
});

test("reviews scoped incremental changes, skips no-ops and confirms the full unordered label set", async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "linear-labels-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const plan = join(dir, "plan.json");
  const opts = { addLabel: ["READY"], removeLabel: ["old"], priority: "urgent" };
  const reads = [snapshot(one, two), page([old], "more"), page([label, keep])];
  const input = { addedLabelIds: ["new"], removedLabelIds: ["old"], priority: 1 };
  await withMockGraphql([...reads], async (requests) => {
    const data = await batchUpdateIssues(refs, opts);
    expect(requests[0]?.query).toContain("labelIds");
    expect(requests[2]?.variables).toEqual({
      after: "more",
      filter: { or: [{ team: { id: { eq: team.id } } }, { team: { null: true } }] },
    });
    expect(data.rows[0]).toMatchObject({
      before: { labelIds: ["keep", "old"] },
      after: { labelIds: ["keep", "new"] },
    });
    expect(data.rows[1]?.changed).toBe(false);
    expect(data.input).toEqual(input);
    await writeFile(plan, JSON.stringify(successEnvelope("issue.batch-update", data)));
  });
  const apply = () => batchUpdateIssues(refs, { ...opts, plan, apply: true });
  for (const stale of [
    [snapshot({ ...one, labelIds: ["old"] }, two), page([label, old, keep])],
    [snapshot(one, two), page([label, { ...old, name: "Renamed" }, keep])],
    [snapshot(one, two), page([child, group, old, keep])],
  ]) {
    await withMockGraphql(stale, async (requests) => {
      await expect(apply()).rejects.toThrow(/plan differs/);
      expect(requests).toHaveLength(2);
    });
  }
  for (const labelIds of [
    two.labelIds,
    ["new"],
    ["new", "keep", "extra"],
    ["new", "keep", "new"],
    undefined,
  ]) {
    await withMockGraphql(
      [
        ...reads,
        { issueBatchUpdate: { success: true, issues: [{ ...one, priority: 1, labelIds }] } },
      ],
      async (requests) => {
        if (labelIds === two.labelIds) expect((await apply()).applied).toBe(true);
        else await expect(apply()).rejects.toThrow(/uncertain/);
        expect(requests).toHaveLength(4);
        expect(requests[3]?.query).toContain("labelIds");
        expect(requests[3]?.variables).toEqual({ ids: [one.id], input });
      },
    );
  }
});

test("rejects ambiguous, missing, duplicate, conflicting, parent and out-of-scope labels", async () => {
  for (const [addLabel, removeLabel] of [
    [["Ready"], []],
    [["missing"], []],
    [["old", "blocked"], []],
    [["new"], ["new"]],
    [[], ["Stage"]],
  ] as const) {
    await withMockGraphql(
      [snapshot(one), page([label, { ...label, id: "other", team: null }, old, group])],
      async () => {
        await expect(
          batchUpdateIssues([one.identifier], {
            addLabel: [...addLabel],
            removeLabel: [...removeLabel],
          }),
        ).rejects.toThrow(/label/i);
      },
    );
  }
  await withMockGraphql([snapshot(one), page([{ ...label, team: { id: "other" } }])], async () => {
    await expect(batchUpdateIssues([one.identifier], { addLabel: ["Ready"] })).rejects.toThrow(
      /scope/,
    );
  });
});

test("guards every row against implicit and explicit single-select swaps and incomplete metadata", async () => {
  for (const groupType of [null, "singleSelect"]) {
    for (const removeLabel of [[], ["old"]]) {
      await withMockGraphql(
        [snapshot(two, one), page([child, sibling, keep, { ...group, groupType }])],
        async () => {
          await expect(
            batchUpdateIssues(refs, { addLabel: ["Ready"], removeLabel }),
          ).rejects.toThrow(/Single-select.*STU-1/);
        },
      );
    }
  }
  for (const nodes of [
    [group, child, keep],
    [child, sibling, keep],
    [{ ...group, groupType: undefined }, child, sibling, keep],
  ]) {
    await withMockGraphql([snapshot(one), page(nodes)], async () => {
      await expect(batchUpdateIssues([one.identifier], { addLabel: ["Ready"] })).rejects.toThrow(
        /verify|metadata/,
      );
    });
  }
});

test("allows multiple additions to multi-select groups only and preserves existing labels", async () => {
  for (const groupType of ["singleSelect", "multiSelect"]) {
    await withMockGraphql(
      [
        snapshot({ ...one, labelIds: ["keep"] }),
        page([child, sibling, keep, { ...group, groupType }]),
      ],
      async () => {
        const preview = batchUpdateIssues([one.identifier], { addLabel: ["Ready", "Blocked"] });
        if (groupType === "singleSelect") await expect(preview).rejects.toThrow(/Single-select/);
        else expect((await preview).rows[0]?.after.labelIds).toEqual(["keep", "new", "old"]);
      },
    );
  }
});
