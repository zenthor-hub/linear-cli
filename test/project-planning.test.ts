import { describe, expect, test } from "vitest";

import {
  buildIssueCreateInput,
  createIssue,
  searchIssues,
  updateIssue,
} from "../src/commands/issues.ts";
import { createMilestone, listMilestones, updateMilestone } from "../src/commands/milestones.ts";
import {
  createProject,
  formatProject,
  getProject,
  listProjectStatuses,
  updateProject,
} from "../src/commands/projects.ts";
import { ConflictError } from "../src/errors.ts";
import {
  issueLookupResponse,
  issueNode,
  projectNode,
  projectsResponse,
  projectStatusesResponse,
  teamsResponse,
  userAda,
  usersResponse,
  withMockGraphql,
} from "./fixtures.ts";

const project = projectNode({ lead: userAda, content: "# Plan\nOld" });
const overview = "# Plan\nNew\n";
const { name, updatedAt } = project;
const read = projectsResponse([project]);

describe("project planning", () => {
  test("discovers statuses and reads progress, teams, lead and the full overview", async () => {
    await withMockGraphql([projectStatusesResponse(), read], async (requests) => {
      expect(await listProjectStatuses({ includeArchived: true })).toHaveLength(2);
      expect(requests[0]?.variables.includeArchived).toBe(true);
      const detail = formatProject(await getProject(name));
      expect(detail).toContain("Lead: Ada");
      expect(detail).toContain("Progress: 25%");
      expect(detail).toContain("Teams: STU");
      expect(detail).toContain("Overview:\n# Plan\nOld");
      expect(requests[1]?.query).toContain("updatedAt");
      expect(requests[1]?.query).toContain("content");
      expect(requests[1]?.variables.filter).toEqual({ name: { eqIgnoreCase: name } });
    });
  });

  test("keeps the short description and overview separate and resolves me", async () => {
    const content = "# Title\n" + "x".repeat(300);
    await withMockGraphql(
      [{ viewer: userAda }, teamsResponse(), projectsResponse([])],
      async (requests) => {
        const plan = await createProject({
          team: "STU",
          name,
          description: "Short",
          content,
          lead: "me",
        });
        expect(plan.input).toEqual({
          teamIds: ["t1"],
          name,
          description: "Short",
          content,
          leadId: "u1",
        });
        expect(requests).toHaveLength(3);
      },
    );
    await withMockGraphql([projectsResponse(), usersResponse()], async () => {
      expect((await updateProject(name, { lead: userAda.email })).input).toEqual({ leadId: "u1" });
    });
  });

  test("previews the diff and checks the same ID before applying the reviewed content and clearing lead", async () => {
    const options = { content: overview, lead: "none" };
    const input = { content: overview, leadId: null };
    await withMockGraphql(
      [
        read,
        read,
        { project },
        { projectUpdate: { success: true, project: projectNode({ content: overview }) } },
      ],
      async (requests) => {
        const plan = await updateProject(name, options);
        expect(plan.input).toEqual(input);
        expect(plan.contentChange?.diff).toContain("-Old\n+New");
        expect(plan.readUpdatedAt).toBe(updatedAt);
        expect(requests).toHaveLength(1);
        const applied = await updateProject(name, {
          ...options,
          apply: true,
          expectUpdatedAt: plan.readUpdatedAt,
        });
        expect(applied.applied).toBe(true);
        expect(requests[2]?.variables).toEqual({ id: "p1" });
        expect(requests[3]?.variables).toEqual({ id: "p1", input });
      },
    );
  });

  test("rejects empty or conflicting input, skips unchanged edits and requires a reviewed timestamp", async () => {
    await withMockGraphql([read, read, read, read], async (requests) => {
      await expect(updateProject(name, { content: "   ", apply: true })).rejects.toThrow(
        /cannot be empty/,
      );
      await expect(
        updateProject(name, { content: overview, contentFile: "-", apply: true }),
      ).rejects.toThrow(/not both/);
      await expect(
        updateProject(name, { content: "# Plan\nOld", apply: true }),
      ).resolves.toMatchObject({ applied: false, input: {} });
      await expect(updateProject(name, { content: overview, apply: true })).rejects.toThrow(
        /--expect-updated-at/,
      );
      expect(requests.every((r) => !r.query.includes("mutation"))).toBe(true);
    });
  });

  test("blocks stale previews and intervening edits even if the timestamp did not change", async () => {
    await withMockGraphql(
      [read, read, { project: projectNode({ content: "Concurrent edit" }) }],
      async (requests) => {
        const options = { content: overview, apply: true, lead: "none" };
        await expect(updateProject(name, { ...options, expectUpdatedAt: "older" })).rejects.toThrow(
          ConflictError,
        );
        await expect(
          updateProject(name, { ...options, expectUpdatedAt: updatedAt }),
        ).rejects.toThrow(ConflictError);
        expect(requests).toHaveLength(3);
      },
    );
  });
});

const beta = {
  id: "m1",
  name: "Beta",
  archivedAt: null,
  description: null,
  targetDate: "2027-01-15",
  status: "next",
  progress: 0,
  sortOrder: 1,
};
function page(nodes: unknown[], endCursor: string | null = null) {
  return {
    project: { projectMilestones: { nodes, pageInfo: { hasNextPage: !!endCursor, endCursor } } },
  };
}

describe("project milestones", () => {
  test("lists within the chosen project and bounds the result", async () => {
    await withMockGraphql([teamsResponse(), read, page([beta], "next")], async (requests) => {
      const list = await listMilestones({ team: "STU", project: name, limit: 1 });
      expect(list.milestones).toEqual([beta]);
      expect(requests[2]?.variables).toEqual({
        projectId: "p1",
        includeArchived: false,
        after: null,
      });
      expect(requests).toHaveLength(3);
    });
  });

  test("checks all pages including archived names for both creation and rename", async () => {
    const pages = [
      read,
      page([beta], "next"),
      page([{ ...beta, id: "m2", name: " Release ", archivedAt: updatedAt }]),
    ];
    const options = { project: name, name: "RELEASE", apply: true };
    await withMockGraphql([...pages, ...pages], async (requests) => {
      await expect(createMilestone(options)).rejects.toThrow(/already exists.*archived/);
      await expect(updateMilestone("m1", options)).rejects.toThrow(/already exists.*archived/);
      expect(requests[2]?.variables).toMatchObject({ after: "next", includeArchived: true });
      expect(requests).toHaveLength(6);
    });
  });

  test("previews and creates, skips unchanged fields and clears a target date", async () => {
    const options = { project: name, name: " Beta ", targetDate: beta.targetDate };
    const input = { projectId: "p1", name: "Beta", targetDate: beta.targetDate };
    const created = { projectMilestoneCreate: { success: true, projectMilestone: beta } };
    const updated = {
      projectMilestoneUpdate: { success: true, projectMilestone: { ...beta, targetDate: null } },
    };
    await withMockGraphql(
      [read, page([]), read, page([]), created, read, page([beta]), read, page([beta]), updated],
      async (requests) => {
        expect(await createMilestone(options)).toMatchObject({ applied: false, input });
        expect(requests).toHaveLength(2);
        expect((await createMilestone({ ...options, apply: true })).applied).toBe(true);
        expect(requests[4]?.variables).toEqual({ input });
        expect((await updateMilestone("m1", { ...options, apply: true })).applied).toBe(false);
        expect(
          (await updateMilestone("beta", { project: name, targetDate: "none", apply: true }))
            .applied,
        ).toBe(true);
        expect(requests[9]?.variables).toEqual({ id: "m1", input: { targetDate: null } });
      },
    );
  });

  test("rejects invalid dates, blank names and unsuccessful writes", async () => {
    await withMockGraphql(
      [read, page([]), { projectMilestoneCreate: { success: false, projectMilestone: null } }],
      async () => {
        const options = { project: name, name: "Beta", apply: true };
        await expect(createMilestone({ ...options, targetDate: "2027-02-29" })).rejects.toThrow(
          /valid YYYY/,
        );
        await expect(createMilestone({ ...options, name: " " })).rejects.toThrow(/empty/);
        await expect(createMilestone(options)).rejects.toThrow(/not created/);
      },
    );
  });
});

describe("issue milestone references", () => {
  const options = { project: name, team: "STU", milestone: "beta", title: "Test" };
  const input = { projectId: "p1", teamId: "t1", projectMilestoneId: "m1", title: "Test" };
  const issue = issueNode({ project, projectMilestone: beta });

  test("shares a mutation-free builder with issue create and resolves across pages", async () => {
    const reads = [teamsResponse(), read, page([], "next"), page([beta])];
    await withMockGraphql(
      [...reads, ...reads, { issueCreate: { success: true, issue } }],
      async (requests) => {
        expect(await buildIssueCreateInput({ ...options, apply: true })).toEqual(input);
        expect(requests).toHaveLength(4);
        expect((await createIssue({ ...options, apply: true })).applied).toBe(true);
        expect(requests[8]?.variables).toEqual({ input });
        expect(requests[8]?.query).toContain("projectMilestone { id name }");
      },
    );
  });

  test("updates in the current project, clears explicitly or when leaving the project", async () => {
    await withMockGraphql(
      [
        issueLookupResponse(issueNode({ project })),
        page([beta]),
        issueLookupResponse(issue),
        issueLookupResponse(issue),
      ],
      async (requests) => {
        expect((await updateIssue("STU-123", { milestone: "m1" })).input).toEqual({
          projectMilestoneId: "m1",
        });
        expect(requests[1]?.variables.projectId).toBe("p1");
        expect((await updateIssue("STU-123", { milestone: "none" })).input).toEqual({
          projectMilestoneId: null,
        });
        expect((await updateIssue("STU-123", { project: "none" })).input).toEqual({
          projectId: null,
          projectMilestoneId: null,
        });
      },
    );
  });

  test("resolves literal names Clear and Null instead of removing an assignment", async () => {
    const milestones = page([
      { ...beta, id: "m2", name: "Clear" },
      { ...beta, id: "m3", name: "Null" },
    ]);
    await withMockGraphql(
      [issueLookupResponse(issue), milestones, read, milestones, issueLookupResponse(issue)],
      async (requests) => {
        expect((await updateIssue("STU-123", { milestone: "Clear" })).input).toEqual({
          projectMilestoneId: "m2",
        });
        await searchIssues({ project: name, milestone: "Null" });
        expect(requests[4]?.variables.filter).toMatchObject({
          projectMilestone: { id: { eq: "m3" } },
        });
      },
    );
  });

  test("refuses ambiguous, missing and out-of-project milestones", async () => {
    await withMockGraphql(
      [
        teamsResponse(),
        read,
        page([beta, { ...beta, id: "m2" }]),
        issueLookupResponse(issue),
        read,
        page([]),
        issueLookupResponse(issue),
      ],
      async (requests) => {
        await expect(createIssue({ ...options, apply: true })).rejects.toThrow(/Ambiguous/);
        await expect(
          updateIssue("STU-123", { project: name, milestone: "foreign", apply: true }),
        ).rejects.toThrow(/No milestone/);
        await expect(
          updateIssue("STU-123", { project: "none", milestone: "m1", apply: true }),
        ).rejects.toThrow(/requires a project/);
        await expect(searchIssues({ milestone: "beta" })).rejects.toThrow(/requires a project/);
        expect(requests).toHaveLength(7);
      },
    );
  });

  test.each([undefined, "Test"])(
    "filters structured and full-text results (query %s)",
    async (query) => {
      const results = { [query ? "searchIssues" : "issues"]: issueLookupResponse(issue).issues };
      await withMockGraphql([read, page([beta]), results, results], async (requests) => {
        await searchIssues({ project: name, milestone: "beta", query, limit: 1 });
        expect(requests[2]?.variables.filter).toEqual({
          project: { id: { eq: "p1" } },
          projectMilestone: { id: { eq: "m1" } },
        });
        await searchIssues({ milestone: "none", query });
        expect(requests[3]?.variables.filter).toEqual({ projectMilestone: { null: true } });
      });
    },
  );
});
