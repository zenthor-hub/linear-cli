import { describe, expect, test, vi } from "vitest";

import { searchIssues } from "../src/commands/issues.ts";
import {
  createProject,
  formatProject,
  formatProjectsList,
  getProject,
  listProjectUpdates,
  listProjects,
  parseProjectUpdateHealth,
  postProjectUpdate,
  resolveProjectReference,
  updateProject,
} from "../src/commands/projects.ts";
import { ConfigError } from "../src/errors.ts";
import {
  issueNode,
  projectNode,
  projectUpdateNode,
  projectStatusesResponse,
  projectUpdatesResponse,
  projectsResponse,
  teamsResponse,
  withMockGraphql,
} from "./fixtures.ts";

describe("offline project workflows", () => {
  test("project reads expose health, dates, and recent updates while human output stays concise", async () => {
    await withMockGraphql(
      [
        projectsResponse([
          projectNode({
            health: "atRisk",
            startDate: "2026-02-01",
            targetDate: "2026-05-01",
            projectUpdates: projectUpdatesResponse([projectUpdateNode({ health: "atRisk" })])
              .projectUpdates,
          }),
        ]),
      ],
      async (requests) => {
        const project = await getProject("Transcriptor");

        expect(project).toMatchObject({
          health: "atRisk",
          startDate: "2026-02-01",
          targetDate: "2026-05-01",
          priority: 2,
          priorityLabel: "High",
          projectUpdates: { nodes: [{ health: "atRisk" }] },
        });
        expect(formatProject(project)).toContain("Recent updates: 1");
        expect(formatProject(project)).toContain("Priority: High");
        expect(requests[0]?.query).toMatch(/priority\s+priorityLabel/);
        expect(requests[0]?.query).toContain("projectUpdates");
      },
    );
  });

  test("project lists and reference resolution use lean queries with explicit archive policy", async () => {
    await withMockGraphql([projectsResponse(), projectsResponse()], async (requests) => {
      const { nodes: projects } = await listProjects();
      const project = await resolveProjectReference("Transcriptor", {
        includeArchived: true,
      });

      expect(projects[0]?.id).toBe("p1");
      expect(formatProjectsList(projects).rows[0]?.priority).toBe("High");
      expect(requests[0]?.query).toMatch(/priority\s+priorityLabel/);
      expect(project.id).toBe("p1");
      expect(requests[0]?.query).not.toContain("projectUpdates");
      expect(requests[0]?.variables.includeArchived).toBe(false);
      expect(requests[1]?.query).not.toContain("projectUpdates");
      expect(requests[1]?.query).not.toContain("targetDateResolution");
      expect(requests[1]?.variables.includeArchived).toBe(true);
    });
  });

  test("project list combines server filters and resumes without changing the JSON data array", async () => {
    const node = projectNode({ startDateResolution: "month", targetDateResolution: "quarter" });
    const pageInfo = { hasNextPage: true, endCursor: "next" };
    await withMockGraphql(
      [
        teamsResponse(),
        { viewer: { id: "u1" } },
        projectStatusesResponse(),
        { projects: { nodes: [node], pageInfo } },
      ],
      async (requests) => {
        const previous = process.argv;
        const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
        try {
          process.argv = [
            "node",
            "linear",
            "project",
            "list",
            "--team",
            "STU",
            "--name",
            "script",
            "--lead",
            "me",
            "--status",
            "started",
            "--priority",
            "none",
            "--health",
            "outdated",
            "--violated-dependencies",
            "--start-from",
            "2026-01-01",
            "--start-to",
            "2026-02-01",
            "--target-to",
            "2026-03-31",
            "--after",
            "previous",
            "--limit",
            "1",
            "--include-archived",
            "--json",
          ];
          await import("../src/linear.ts");
          expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
            ok: true,
            operation: "project.list",
            data: [node],
            pageInfo,
          });
          expect(requests[3]?.variables).toEqual({
            first: 1,
            after: "previous",
            includeArchived: true,
            filter: {
              accessibleTeams: { some: { id: { eq: "t1" } } },
              name: { containsIgnoreCase: "script" },
              lead: { id: { eq: "u1" } },
              status: { id: { eq: "ps1" } },
              priority: { eq: 0 },
              healthWithAge: { eq: "outdated" },
              hasViolatedRelations: { eq: true },
              startDate: { gte: "2026-01-01", lte: "2026-02-01" },
              targetDate: { lte: "2026-03-31" },
            },
          });
          expect(requests[3]?.query).toContain("targetDateResolution");
          expect(requests[3]?.query).not.toContain("relations");
        } finally {
          process.argv = previous;
          stdout.mockRestore();
        }
      },
    );
  });

  test("project list follows short pages and preserves month and quarter precision", async () => {
    const node = projectNode({ startDateResolution: "month", targetDateResolution: "quarter" });
    await withMockGraphql(
      [
        { projects: { nodes: [node], pageInfo: { hasNextPage: true, endCursor: "one" } } },
        projectsResponse([projectNode({ id: "p2" })]),
      ],
      async (requests) => {
        const result = await listProjects({
          limit: 2,
          health: "noUpdate",
          targetFrom: "2026-01-01",
        });
        expect(result.nodes.map((p) => p.id)).toEqual(["p1", "p2"]);
        expect(result.pageInfo.hasNextPage).toBe(false);
        expect(requests[1]?.variables).toMatchObject({
          after: "one",
          first: 1,
          filter: { healthWithAge: { eq: "noUpdate" }, targetDate: { gte: "2026-01-01" } },
        });
        expect(formatProjectsList(result.nodes).rows[0]).toMatchObject({
          start: "2026-01",
          target: "2026-03-31 (quarter)",
        });
      },
    );
  });

  test("invalid filters fail before lookup and repeated cursors fail even at the limit", async () => {
    await withMockGraphql(
      [
        {
          projects: { nodes: [projectNode()], pageInfo: { hasNextPage: true, endCursor: "same" } },
        },
      ],
      async (requests) => {
        for (const options of [
          { health: "bad" },
          { startFrom: "none" },
          { targetTo: "2026-02-29" },
          { targetFrom: "2026-04-01", targetTo: "2026-03-31" },
          { after: " " },
        ]) {
          await expect(listProjects({ ...options, team: "STU" })).rejects.toThrow(ConfigError);
        }
        expect(requests).toHaveLength(0);
        await expect(listProjects({ after: "same", limit: 1 })).rejects.toThrow(/cursor/);
      },
    );
  });

  test("createProject previews the resolved input and applies it only when requested", async () => {
    const options = {
      name: "  Export  ",
      team: "stu",
      description: "Ship export",
      status: "started",
      priority: "Urgent",
    };
    const input = {
      name: "Export",
      teamIds: ["t1"],
      description: "Ship export",
      statusId: "ps1",
      priority: 1,
    };
    const reads = [projectStatusesResponse(), teamsResponse(), projectsResponse()];
    await withMockGraphql([...reads], async (requests) => {
      const plan = await createProject(options);
      expect(plan).toMatchObject({ applied: false, input, team: { key: "STU" } });
      expect(requests).toHaveLength(3);
      expect(requests[2]?.variables).toMatchObject({
        filter: {
          accessibleTeams: { some: { id: { eq: "t1" } } },
          name: { containsIgnoreCase: "Export" },
        },
        includeArchived: true,
      });
    });

    const project = projectNode({ name: "Export", priority: 1, priorityLabel: "Urgent" });
    await withMockGraphql(
      [...reads, { projectCreate: { success: true, project } }],
      async (requests) => {
        const created = await createProject({ ...options, apply: true });
        expect(created).toMatchObject({ applied: true, result: project });
        expect(requests.at(-1)?.query).toContain("mutation ProjectCreate(");
        expect(requests.at(-1)?.variables).toEqual({ input });
      },
    );
  });

  test("createProject omits unspecified fields and rejects an unsuccessful mutation", async () => {
    const options = { team: "STU", name: "Export" };
    await withMockGraphql([teamsResponse(), projectsResponse([])], async () => {
      expect((await createProject(options)).input).toStrictEqual({
        teamIds: ["t1"],
        name: "Export",
      });
    });
    await withMockGraphql(
      [teamsResponse(), projectsResponse([]), { projectCreate: { success: false, project: null } }],
      async () => {
        await expect(createProject({ ...options, apply: true })).rejects.toThrow(/not created/);
      },
    );
  });

  test.each([null, "2026-03-01"])(
    "createProject rejects duplicate names on later pages (archivedAt %s)",
    async (archivedAt) => {
      await withMockGraphql(
        [
          teamsResponse(),
          { projects: { nodes: [], pageInfo: { hasNextPage: true, endCursor: "next" } } },
          projectsResponse([projectNode({ archivedAt })]),
        ],
        async (requests) => {
          await expect(
            createProject({ team: "STU", name: " TRANSCRIPTOR ", apply: true }),
          ).rejects.toThrow(/already exists for STU.*p1/);
          expect(requests).toHaveLength(3);
          expect(requests[2]?.variables.after).toBe("next");
        },
      );
    },
  );

  test.each([
    [{ hasNextPage: true, endCursor: null }, /missing pagination cursor/i],
    [null, /invalid pagination metadata/i],
  ] as const)(
    "createProject refuses to write with incomplete duplicate check metadata %j",
    async (pageInfo, error) => {
      await withMockGraphql(
        [teamsResponse(), { projects: { nodes: [], pageInfo } }],
        async (requests) => {
          await expect(createProject({ team: "STU", name: "Export", apply: true })).rejects.toThrow(
            error,
          );
          expect(requests).toHaveLength(2);
        },
      );
    },
  );

  test("project resolution rejects an apparent match when the cursor cycles", async () => {
    const pages = ["a", "b", "a"].map((endCursor, index) => ({
      projects: {
        nodes: index === 0 ? [projectNode()] : [],
        pageInfo: { hasNextPage: true, endCursor },
      },
    }));
    await withMockGraphql(pages, async (requests) => {
      await expect(resolveProjectReference("Transcriptor")).rejects.toThrow(
        /repeated pagination cursor/i,
      );
      expect(requests.map(({ variables }) => variables.after)).toEqual([null, "a", "b"]);
    });
  });

  test("invalid create arguments fail before a request", async () => {
    await withMockGraphql([], async (requests) => {
      for (const invalid of [
        { name: "  " },
        { team: "" },
        { status: " " },
        { priority: "5" },
        { priority: "constructor" },
        { description: "🎧".repeat(256) },
        { description: "Summary", descriptionFile: "summary.md" },
      ]) {
        await expect(
          createProject({ name: "Export", team: "STU", apply: true, ...invalid }),
        ).rejects.toThrow(ConfigError);
      }
      expect(requests).toHaveLength(0);
    });
  });

  test("a project ID cannot bypass the team filter on priority updates", async () => {
    await withMockGraphql([teamsResponse(), projectsResponse([])], async (requests) => {
      await expect(
        updateProject("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", {
          team: "STU",
          priority: "urgent",
          apply: true,
        }),
      ).rejects.toThrow(/No project found for STU/);
      expect(requests[1]?.variables.filter).toEqual({
        accessibleTeams: { some: { id: { eq: "t1" } } },
      });
    });
  });

  test("updateProject clears priority without changing other fields", async () => {
    const project = projectNode({ priority: 0, priorityLabel: "No priority" });
    await withMockGraphql(
      [projectsResponse(), { projectUpdate: { success: true, project } }],
      async (requests) => {
        const result = await updateProject("Transcriptor", { priority: "none", apply: true });
        expect(result.result?.priority).toBe(0);
        expect(requests[1]?.variables).toEqual({ id: "p1", input: { priority: 0 } });
      },
    );
  });

  test("updateProject dry-run resolves current state and planned changes", async () => {
    await withMockGraphql(
      [
        projectsResponse(),
        projectStatusesResponse([{ id: "ps2", name: "Paused", type: "paused" }]),
      ],
      async (requests) => {
        const result = await updateProject("Transcriptor", {
          description: "New description",
          name: "Transcriptor v2",
          status: "Paused",
          priority: "urgent",
          startDate: "2026-02-01",
          targetDate: "2026-04-01",
        });

        expect(result.applied).toBe(false);
        expect(result.project.id).toBe("p1");
        expect(result.input).toEqual({
          name: "Transcriptor v2",
          description: "New description",
          statusId: "ps2",
          priority: 1,
          startDate: "2026-02-01",
          targetDate: "2026-04-01",
        });
        expect(result.plannedChanges).toMatchObject({
          status: { from: "In Progress", to: "Paused" },
          priority: { from: 2, to: 1 },
          startDate: { from: "2026-01-01", to: "2026-02-01" },
        });
        expect(requests).toHaveLength(2);
      },
    );
  });

  test("updateProject applies the planned input and returns the resulting project URL", async () => {
    const updated = projectNode({
      name: "Transcriptor v2",
      description: "New description",
      status: { id: "ps2", name: "Paused", type: "paused" },
    });
    await withMockGraphql(
      [
        projectsResponse(),
        projectStatusesResponse([{ id: "ps2", name: "Paused", type: "paused" }]),
        { projectUpdate: { success: true, project: updated } },
      ],
      async (requests) => {
        const result = await updateProject("Transcriptor", {
          name: "Transcriptor v2",
          description: "New description",
          status: "Paused",
          apply: true,
        });

        expect(result.applied).toBe(true);
        expect(result.result?.url).toBe(updated.url);
        expect(requests.at(-1)?.variables).toEqual({
          id: "p1",
          input: {
            name: "Transcriptor v2",
            description: "New description",
            statusId: "ps2",
          },
        });
      },
    );
  });

  test("updateProject treats an unchanged update as a no-op even with --apply", async () => {
    await withMockGraphql([projectsResponse()], async (requests) => {
      const result = await updateProject("Transcriptor", {
        description: "Transcription work",
        priority: "2",
        apply: true,
      });

      expect(result.applied).toBe(false);
      expect(result.input).toEqual({});
      expect(result.plannedChanges).toEqual({});
      expect(requests).toHaveLength(1);
    });
  });

  test("project validation rejects long descriptions, bad dates, and invalid health", async () => {
    await withMockGraphql([projectsResponse()], async () => {
      await expect(
        updateProject("Transcriptor", { description: "x".repeat(255) }),
      ).resolves.toMatchObject({ applied: false });
    });

    await withMockGraphql([projectsResponse()], async () => {
      await expect(updateProject("Transcriptor", { description: "x".repeat(256) })).rejects.toThrow(
        /255 Unicode characters or fewer/,
      );
    });

    await withMockGraphql([projectsResponse()], async () => {
      await expect(updateProject("Transcriptor", { startDate: "2026-02-31" })).rejects.toThrow(
        /valid YYYY-MM-DD/,
      );
    });

    await withMockGraphql([projectsResponse()], async () => {
      await expect(
        postProjectUpdate("Transcriptor", { body: "Update", health: "blocked" }),
      ).rejects.toThrow(ConfigError);
    });
  });

  test("postProjectUpdate dry-run validates body and includes project health changes", async () => {
    await withMockGraphql([projectsResponse([projectNode({ health: "atRisk" })])], async () => {
      const result = await postProjectUpdate("Transcriptor", {
        body: "We are back on track.",
        health: "onTrack",
      });

      expect(result.applied).toBe(false);
      expect(result.input).toEqual({
        projectId: "p1",
        body: "We are back on track.",
        health: "onTrack",
      });
      expect(result.plannedChanges.health).toEqual({ from: "atRisk", to: "onTrack" });
    });

    await withMockGraphql([projectsResponse()], async () => {
      await expect(
        postProjectUpdate("Transcriptor", { body: "  ", health: "onTrack" }),
      ).rejects.toThrow(/body is required/);
    });
  });

  test("postProjectUpdate applies and returns the project-update URL", async () => {
    const update = {
      id: "pu2",
      body: "Status report",
      health: "offTrack",
      url: "https://linear.app/mirelo/project-update/pu2",
      createdAt: "2026-02-02T00:00:00.000Z",
      updatedAt: "2026-02-02T00:00:00.000Z",
      user: { id: "u1", name: "Ada" },
    };
    await withMockGraphql(
      [projectsResponse(), { projectUpdateCreate: { success: true, projectUpdate: update } }],
      async (requests) => {
        const result = await postProjectUpdate("Transcriptor", {
          body: "Status report",
          health: "offTrack",
          apply: true,
        });

        expect(result.applied).toBe(true);
        expect(result.result?.url).toBe(update.url);
        expect(requests.at(-1)?.variables).toEqual({
          input: { projectId: "p1", body: "Status report", health: "offTrack" },
        });
      },
    );
  });

  test("listProjectUpdates resolves the project, applies the limit, and scopes the filter", async () => {
    await withMockGraphql(
      [
        projectsResponse(),
        projectUpdatesResponse([
          { id: "pu1", body: "First", health: "onTrack", url: "u1" },
          { id: "pu2", body: "Second", health: "atRisk", url: "u2" },
        ]),
      ],
      async (requests) => {
        const result = await listProjectUpdates("Transcriptor", { limit: 1 });

        expect(result.project.id).toBe("p1");
        expect(result.updates).toHaveLength(1);
        expect(requests[0]?.query).not.toContain("projectUpdates");
        expect(requests[0]?.variables.includeArchived).toBe(false);
        expect(requests.at(-1)?.variables).toMatchObject({
          filter: { project: { id: { eq: "p1" } } },
          includeArchived: false,
        });
      },
    );
  });

  test("issue search can filter by a project without a team", async () => {
    await withMockGraphql(
      [
        projectsResponse(),
        { issues: { nodes: [issueNode()], pageInfo: { hasNextPage: false, endCursor: null } } },
      ],
      async (requests) => {
        const issues = await searchIssues({ project: "Transcriptor", limit: 1 });

        expect(issues).toHaveLength(1);
        expect(requests.at(-1)?.variables.filter).toEqual({ project: { id: { eq: "p1" } } });
      },
    );
  });

  test("team-scoped issue project resolution follows issue archive policy", async () => {
    await withMockGraphql(
      [
        teamsResponse(),
        projectsResponse(),
        { issues: { nodes: [issueNode()], pageInfo: { hasNextPage: false, endCursor: null } } },
      ],
      async (requests) => {
        const issues = await searchIssues({
          team: "STU",
          project: "Transcriptor",
          includeArchived: true,
          limit: 1,
        });

        expect(issues).toHaveLength(1);
        expect(requests[1]?.query).not.toContain("projectUpdates");
        expect(requests[1]?.variables.includeArchived).toBe(true);
        expect(requests[2]?.variables.includeArchived).toBe(true);
      },
    );
  });

  test("archived project references require includeArchived consistently across scopes", async () => {
    const archivedProject = projectNode({ archivedAt: "2026-03-01T00:00:00.000Z" });

    await withMockGraphql([projectsResponse([archivedProject])], async () => {
      await expect(resolveProjectReference("Transcriptor")).rejects.toThrow(
        "No project found for: Transcriptor",
      );
    });

    await withMockGraphql(
      [
        teamsResponse(),
        projectsResponse([archivedProject]),
        { issues: { nodes: [issueNode()], pageInfo: { hasNextPage: false, endCursor: null } } },
      ],
      async (requests) => {
        await expect(
          searchIssues({ team: "STU", project: "Transcriptor", includeArchived: true, limit: 1 }),
        ).resolves.toHaveLength(1);
        expect(requests[1]?.variables.includeArchived).toBe(true);
        expect(requests[2]?.variables.includeArchived).toBe(true);
      },
    );
  });

  test("project reference matching preserves no-match and ambiguity errors", async () => {
    await withMockGraphql([projectsResponse([])], async () => {
      await expect(resolveProjectReference("Missing")).rejects.toThrow(
        "No project found for: Missing",
      );
    });

    await withMockGraphql(
      [
        projectsResponse([
          projectNode({ id: "p1", name: "Same" }),
          projectNode({ id: "p2", name: "Same" }),
        ]),
      ],
      async () => {
        await expect(resolveProjectReference("Same")).rejects.toThrow(
          "Project reference is ambiguous: Same",
        );
      },
    );
  });

  test("health validation accepts only the Linear enum values", () => {
    expect(parseProjectUpdateHealth("onTrack")).toBe("onTrack");
    expect(() => parseProjectUpdateHealth("On Track")).toThrow(ConfigError);
  });
});
