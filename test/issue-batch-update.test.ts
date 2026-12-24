import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { batchUpdateIssues, formatBatchUpdate } from "../src/commands/batch-update.ts";
import { successEnvelope } from "../src/output/format.ts";
import { rawGraphqlBody, withMockGraphql } from "./fixtures.ts";

function issue(n: number) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    identifier: `STU-${n}`,
    team: { id: "team", key: "STU" },
    updatedAt: "2026-01-01T00:00:00Z",
    archivedAt: null,
    trashed: false,
    priority: 1,
    estimate: 0,
    dueDate: null,
  };
}
const one = issue(1);
const two = issue(2);
const high = { priority: "high" };
const refs = ["STU-1", two.id];
function snapshot(nodes: unknown[] = [two, one]) {
  return {
    viewer: { id: "user" },
    organization: { id: "workspace", urlKey: "studio" },
    issues: { pageInfo: { hasNextPage: false }, nodes },
  };
}

let dir: string;
let plan: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "linear-update-"));
  plan = join(dir, "plan.json");
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

async function preview(targets = refs, options = high, nodes: unknown[] = [two, one]) {
  return withMockGraphql([snapshot(nodes)], async (requests) => {
    const data = await batchUpdateIssues(targets, options);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.query).toContain("query BatchUpdateTargets");
    const envelope = successEnvelope("issue.batch-update", data);
    await writeFile(plan, JSON.stringify(envelope));
    return envelope;
  });
}

describe("reviewed batch updates", () => {
  test("uses explicit filters and writes the shared patch once, excluding no-ops", async () => {
    const nodes = [
      { ...two, priority: 2 },
      { ...one, estimate: 3, dueDate: "2026-02-01" },
    ];
    const options = { ...high, estimate: "0", dueDate: "none" };
    const { data } = await preview(refs, options, nodes);
    expect(data.rows[0]).toMatchObject({
      id: one.id,
      before: { estimate: 3 },
      after: { estimate: 0, dueDate: null, priority: 2 },
    });
    expect(formatBatchUpdate(data)).toContain("STU-2 unchanged");
    await withMockGraphql(
      [
        snapshot(nodes.toReversed()),
        { issueBatchUpdate: { success: true, issues: [{ ...one, priority: 2 }] } },
      ],
      async (requests) => {
        expect((await batchUpdateIssues(refs, { ...options, plan, apply: true })).applied).toBe(
          true,
        );
        expect(requests).toHaveLength(2);
        expect(requests[0]?.variables).toEqual({
          targets: [{ team: { key: { eq: "STU" } }, number: { eq: 1 } }, { id: { eq: two.id } }],
        });
        expect(requests[1]?.query).toContain("mutation IssueBatchUpdate");
        expect(requests[1]?.variables).toEqual({
          ids: [one.id],
          input: { priority: 2, estimate: 0, dueDate: null },
        });
      },
    );
  });

  test("accepts 50 and never writes an all-unchanged batch", async () => {
    const nodes = Array.from({ length: 50 }, (_, i) => issue(i + 1));
    const targets = nodes.map((row) => row.identifier);
    const options = { priority: "urgent" };
    await preview(targets, options, nodes);
    await withMockGraphql([snapshot(nodes)], async (requests) => {
      expect(await batchUpdateIssues(targets, { ...options, plan, apply: true })).toMatchObject({
        applied: false,
        ids: [],
      });
      expect(requests).toHaveLength(1);
    });
  });

  test("refuses invalid targets, empty or invalid patches and unreviewed apply before reads", async () => {
    await withMockGraphql([], async (requests) => {
      for (const targets of [[], Array<string>(51).fill("STU-1"), ["search"], ["STU-*"]]) {
        await expect(batchUpdateIssues(targets, high)).rejects.toThrow();
      }
      for (const opts of [
        {},
        { dueDate: "2026-02-30" },
        { estimate: "-1" },
        { ...high, apply: true },
      ]) {
        await expect(batchUpdateIssues(refs, opts)).rejects.toThrow();
      }
      expect(requests).toHaveLength(0);
    });
  });

  test("rejects aliases, ambiguous, missing, extra, cross-team and incomplete reads", async () => {
    const truncated = snapshot();
    truncated.issues.pageInfo.hasNextPage = true;
    for (const response of [
      truncated,
      snapshot([one]),
      snapshot([one, one, two]),
      snapshot([one, two, issue(3)]),
      snapshot([one, { ...two, team: { id: "other", key: "OPS" } }]),
      snapshot([one, { ...two, updatedAt: undefined }]),
      snapshot([one, { ...two, trashed: true }]),
      { ...snapshot(), viewer: {} },
    ]) {
      await withMockGraphql([response], async () => {
        await expect(batchUpdateIssues(refs, high)).rejects.toThrow();
      });
    }
    await withMockGraphql([snapshot([one])], async () => {
      await expect(batchUpdateIssues(["stu-1", one.id], high)).rejects.toThrow(/Duplicate/);
    });
  });

  test("rechecks the whole envelope, identity, exact targets, version and field values", async () => {
    const envelope = await preview();
    const { data } = envelope;
    for (const saved of [
      data,
      null,
      { ...envelope, extra: true },
      { ...envelope, operation: "issue.batch-create" },
      { ...envelope, data: { ...data, profile: "other" } },
      { ...envelope, data: { ...data, applied: true } },
      { ...envelope, data: { ...data, ids: [one.id] } },
    ]) {
      await writeFile(plan, JSON.stringify(saved));
      await withMockGraphql([snapshot()], async (requests) => {
        await expect(batchUpdateIssues(refs, { ...high, plan, apply: true })).rejects.toThrow(
          /plan differs/,
        );
        expect(requests).toHaveLength(1);
      });
    }
    await writeFile(plan, JSON.stringify(envelope));
    for (const response of [
      { ...snapshot(), viewer: { id: "other" } },
      { ...snapshot(), organization: { id: "other", urlKey: "studio" } },
      snapshot([{ ...one, id: issue(3).id }, two]),
      snapshot([{ ...one, updatedAt: "2026-01-02T00:00:00Z" }, two]),
      snapshot([{ ...one, estimate: 1 }, two]),
    ]) {
      await withMockGraphql([response], async (requests) => {
        await expect(batchUpdateIssues(refs, { ...high, plan, apply: true })).rejects.toThrow(
          /plan differs/,
        );
        expect(requests).toHaveLength(1);
      });
    }
    await withMockGraphql([snapshot()], async () => {
      await expect(batchUpdateIssues(refs, { priority: "low", plan, apply: true })).rejects.toThrow(
        /plan differs/,
      );
    });
  });

  test("fails closed without replaying partial, mismatched and uncertain writes", async () => {
    await preview();
    const updated = { ...one, priority: 2 };
    for (const response of [
      rawGraphqlBody({ errors: [{ message: "lost response" }] }),
      { issueBatchUpdate: { success: false, issues: [] } },
      ...[
        [updated],
        [updated, updated],
        [updated, two],
        [updated, { ...issue(3), priority: 2 }],
      ].map((issues) => ({ issueBatchUpdate: { success: true, issues } })),
    ]) {
      await withMockGraphql([snapshot(), response], async (requests) => {
        await expect(batchUpdateIssues(refs, { ...high, plan, apply: true })).rejects.toThrow(
          /uncertain/,
        );
        expect(requests).toHaveLength(2);
      });
    }
  });
});
