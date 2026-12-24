import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { batchCreateIssues, formatIssueBatch } from "../src/commands/batch-create.ts";
import { successEnvelope } from "../src/output/format.ts";
import {
  issueLookupResponse,
  projectsResponse,
  rawGraphqlBody,
  teamsResponse,
  withMockGraphql,
} from "./fixtures.ts";

const identity = {
  viewer: { id: "user-1" },
  organization: { id: "org-1", urlKey: "studio" },
};
const issue = { key: "export", title: "Ship export" };
const spec = { team: "STU", issues: [issue] };
const empty = { issues: { nodes: [] } };
let dir: string;
let file: string;
let plan: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "linear-batch-"));
  file = join(dir, "spec.json");
  plan = join(dir, "plan.json");
});
afterEach(async () => rm(dir, { recursive: true, force: true }));

async function preview(input: unknown = spec, responses: unknown[] = []) {
  await writeFile(file, JSON.stringify(input));
  return withMockGraphql([identity, teamsResponse(), ...responses], async (requests) => {
    const data = await batchCreateIssues({ file });
    expect(data.applied).toBe(false);
    expect(requests.some((r) => r.query.includes("mutation "))).toBe(false);
    await writeFile(plan, JSON.stringify(successEnvelope("issue.batch-create", data)));
    return data;
  });
}

describe("offline issue batch creation", () => {
  test("orders parents first and maps out-of-order results to the exact reviewed IDs", async () => {
    const data = await preview(
      {
        team: "Studio",
        project: "Transcriptor",
        issues: [
          {
            key: "test",
            title: "Test export",
            parentKey: "export",
            estimate: 0,
            priority: "urgent",
          },
          { ...issue, priority: 0, description: "Review the plan" },
        ],
      },
      [projectsResponse()],
    );
    const [parent, child] = data.mapping;
    expect(data).toMatchObject({
      workspace: identity.organization,
      viewerId: "user-1",
      team: { key: "STU", id: "t1" },
      mapping: [{ key: "export" }, { key: "test" }],
      input: {
        issues: [
          {
            teamId: "t1",
            projectId: "p1",
            id: parent?.id,
            title: issue.title,
            description: "Review the plan",
            priority: 0,
          },
          {
            teamId: "t1",
            projectId: "p1",
            id: child?.id,
            title: "Test export",
            parentId: parent?.id,
            estimate: 0,
            priority: 1,
          },
        ],
      },
    });
    expect(formatIssueBatch(data)).toContain("studio/STU");
    const result = [
      { id: child?.id, identifier: "STU-2", title: "Test export", url: "url2" },
      { id: parent?.id, identifier: "STU-1", title: issue.title, url: "url1" },
    ];
    await withMockGraphql(
      [
        identity,
        teamsResponse(),
        projectsResponse(),
        empty,
        { issueBatchCreate: { success: true, issues: result } },
      ],
      async (requests) => {
        const applied = await batchCreateIssues({ file, plan, apply: true });
        expect(applied).toMatchObject({
          applied: true,
          result: [
            { key: "export", identifier: "STU-1" },
            { key: "test", identifier: "STU-2" },
          ],
        });
        expect(formatIssueBatch(applied)).toContain("test: STU-2 url2");
        expect(requests.filter((r) => r.query.includes("mutation "))).toHaveLength(1);
        expect(requests.at(-2)?.variables).toEqual({ ids: [parent?.id, child?.id] });
        expect(requests.at(-1)?.query).toContain("mutation IssueBatchCreate");
        expect(requests.at(-1)?.variables).toEqual({ input: data.input });
      },
    );
  });

  test("supports an existing parent and never auto-splits at 50 issues", async () => {
    const data = await preview(
      {
        team: "STU",
        issues: Array.from({ length: 50 }, (_, i) => ({
          key: String(i),
          title: `Issue ${i}`,
          parent: i === 0 ? "STU-123" : undefined,
        })),
      },
      [issueLookupResponse()],
    );
    expect(data.input.issues[0]).toMatchObject({ parentId: "i1" });
    expect(new Set(data.mapping.map((entry) => entry.id)).size).toBe(50);
  });

  test("resolves a shared milestone once and refuses a changed milestone before applying", async () => {
    const milestones = (id: string) => ({
      project: {
        projectMilestones: {
          nodes: [{ id, name: "Beta" }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    });
    const data = await preview(
      {
        team: "STU",
        project: "Transcriptor",
        issues: [
          { ...issue, milestone: "Beta" },
          { key: "qa", title: "Verify", milestone: "Beta" },
        ],
      },
      [projectsResponse(), milestones("m1")],
    );
    expect(data.input.issues.map((row) => row.projectMilestoneId)).toEqual(["m1", "m1"]);
    await withMockGraphql(
      [identity, teamsResponse(), projectsResponse(), milestones("m2")],
      async (requests) => {
        await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(/differs/);
        expect(requests).toHaveLength(4);
      },
    );
  });

  test("invalid manifests and unreviewed writes fail before any request", async () => {
    await withMockGraphql([], async (requests) => {
      await expect(batchCreateIssues({ file, apply: true })).rejects.toThrow(/--plan/);
      await writeFile(file, "[invalid");
      await expect(batchCreateIssues({ file })).rejects.toThrow(/valid JSON/);
      for (const rows of [
        [],
        Array.from({ length: 51 }, (_, i) => ({ ...issue, key: String(i) })),
        [issue, issue],
        [{ ...issue, title: "  " }],
        [{ ...issue, apply: true }],
        [{ ...issue, descriptionFile: "local.txt" }],
        [{ ...issue, dueDate: "2026-02-31" }],
        [{ ...issue, parentKey: "missing" }],
        [{ ...issue, parentKey: "export", parent: "STU-1" }],
        [
          { ...issue, parentKey: "b" },
          { key: "b", title: "B", parentKey: "export" },
        ],
      ]) {
        await writeFile(file, JSON.stringify({ team: "STU", issues: rows }));
        await expect(batchCreateIssues({ file })).rejects.toThrow();
      }
      expect(requests).toHaveLength(0);
    });
  });

  test("refuses stale input, identity changes and untrusted extra fields in the saved plan", async () => {
    const data = await preview();
    await withMockGraphql(
      [{ ...identity, organization: { ...identity.organization, id: "org-2" } }, teamsResponse()],
      async () => {
        await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(/differs/);
      },
    );
    await writeFile(file, JSON.stringify({ ...spec, issues: [{ ...issue, title: "Changed" }] }));
    await withMockGraphql([identity, teamsResponse()], async () => {
      await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(/differs/);
    });
    await writeFile(file, JSON.stringify(spec));
    await writeFile(
      plan,
      JSON.stringify(successEnvelope("issue.batch-create", { ...data, extra: true })),
    );
    await withMockGraphql([identity, teamsResponse()], async () => {
      await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(/differs/);
    });
  });

  test("rechecks saved UUIDs, including archived issues, and refuses replay", async () => {
    const data = await preview();
    await withMockGraphql(
      [
        identity,
        teamsResponse(),
        { issues: { nodes: [{ id: data.mapping[0]?.id, identifier: "STU-1" }] } },
      ],
      async (requests) => {
        await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(
          /already exist: STU-1/,
        );
        expect(requests.at(-1)?.query).toContain("includeArchived: true");
        expect(requests).toHaveLength(3);
      },
    );
  });

  test("refuses to report success for failed, uncertain or incomplete mutation results", async () => {
    await preview();
    for (const [response, error] of [
      [rawGraphqlBody({ errors: [{ message: "Timeout" }] }), /unconfirmed/],
      [{ issueBatchCreate: { success: false, issues: [] } }, /failed/],
      [{ issueBatchCreate: { success: true, issues: [] } }, /Incomplete/],
      [{ issueBatchCreate: null }, /Incomplete/],
    ] as const) {
      await withMockGraphql([identity, teamsResponse(), empty, response], async (requests) => {
        await expect(batchCreateIssues({ file, plan, apply: true })).rejects.toThrow(error);
        expect(requests).toHaveLength(4);
      });
    }
  });
});
