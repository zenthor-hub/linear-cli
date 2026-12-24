import { Command } from "commander";
import { describe, expect, test, vi } from "vitest";

import { addGlobalOptions } from "../src/cli/shared.ts";
import { addViewCommands } from "../src/cli/views.ts";
import { getView, listViews, viewResults } from "../src/commands/views.ts";
import { withMockGraphql } from "./fixtures.ts";

const id = "11111111-2222-4333-8444-555555555555";
const view = { id, name: "Inbox", modelName: "Issue" };
function page(nodes: unknown[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}

describe("saved views", () => {
  test("list JSON keeps the data array and continuation separate", async () => {
    const customViews = page([view], "next");
    await withMockGraphql([{ customViews }], async (requests) => {
      const program = addGlobalOptions(new Command());
      addViewCommands(program);
      const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        await program.parseAsync(["view", "list", "--after", "start", "--limit", "1", "--json"], {
          from: "user",
        });
        expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toMatchObject({
          operation: "view.list",
          data: [view],
          pageInfo: customViews.pageInfo,
        });
        expect(requests[0]?.variables).toEqual({ first: 1, after: "start" });
      } finally {
        output.mockRestore();
      }
    });
  });
  test("rejects duplicate names across pages", async () => {
    await withMockGraphql(
      [{ customViews: page([view], "next") }, { customViews: page([{ ...view, id: "other" }]) }],
      async (requests) => {
        await expect(getView(view.name)).rejects.toThrow("Ambiguous");
        expect(requests[1]?.variables).toEqual({
          filter: { name: { eq: view.name } },
          first: 1,
          after: "next",
        });
      },
    );
  });
  test("exact names require a confirmed end to the search", async () => {
    const customViews = { nodes: [view], pageInfo: { endCursor: "next" } };
    await withMockGraphql([{ customViews }], async () => {
      await expect(getView(view.name)).rejects.toThrow("pagination metadata");
    });
  });
  test("invalid paging options fail before view lookup", async () => {
    await withMockGraphql([], async (requests) => {
      await expect(viewResults("issues", id, { limit: 0 })).rejects.toThrow("--limit");
      await expect(viewResults("projects", id, { after: " " })).rejects.toThrow("--after");
      expect(requests).toHaveLength(0);
    });
  });
  test("missing views cannot appear as empty results", async () => {
    await withMockGraphql([{ customViews: page([]) }, { customView: null }], async () => {
      await expect(getView("Missing")).rejects.toThrow("not found");
      await expect(viewResults("issues", id)).rejects.toThrow("not found");
    });
  });
  test.each(["Project", "Initiative", "FeedItem"])(
    "rejects %s before requesting issues",
    async (modelName) => {
      await withMockGraphql([{ customView: { ...view, modelName } }], async (requests) => {
        await expect(viewResults("issues", id)).rejects.toThrow(modelName);
        expect(requests).toHaveLength(1);
      });
    },
  );
  test("uses the native issues connection and requests only remaining rows", async () => {
    const issues = (key: string, cursor: string) => ({
      customView: { ...view, issues: page([{ identifier: key }], cursor) },
    });
    await withMockGraphql(
      [{ customViews: page([view]) }, issues("A", "middle"), issues("B", "end")],
      async (requests) => {
        expect(await viewResults("issues", view.name, { limit: 2, after: "start" })).toEqual(
          page([{ identifier: "A" }, { identifier: "B" }], "end"),
        );
        expect(requests.slice(1).map((r) => r.variables)).toEqual([
          { id, first: 2, after: "start" },
          { id, first: 1, after: "middle" },
        ]);
        expect(requests[1]?.query).toContain("issues(first: $first, after: $after)");
        expect(requests[1]?.query).not.toMatch(/filter|includeSubTeams|orderBy/);
      },
    );
  });
  test("accepts an empty project view by ID", async () => {
    const project = { ...view, modelName: "Project" };
    await withMockGraphql(
      [{ customView: project }, { customView: { ...project, projects: page([]) } }],
      async (requests) => {
        expect(await viewResults("projects", id)).toEqual(page([]));
        expect(requests[0]?.variables).toEqual({ id });
        expect(requests[1]?.query).toContain("projects(first: $first, after: $after)");
        expect(requests[1]?.query).not.toMatch(/filter|includeSubTeams|orderBy/);
      },
    );
  });
  test("rechecks the model during execution", async () => {
    await withMockGraphql(
      [{ customView: view }, { customView: { ...view, modelName: "Project", issues: page([]) } }],
      async () => {
        await expect(viewResults("issues", id)).rejects.toThrow("changed type");
      },
    );
  });
  test.each([null, "start"])(
    "rejects broken continuation %s even at the limit",
    async (endCursor) => {
      await withMockGraphql(
        [{ customViews: { nodes: [view], pageInfo: { hasNextPage: true, endCursor } } }],
        async () => {
          await expect(listViews({ limit: 1, after: "start" })).rejects.toThrow(
            "pagination cursor",
          );
        },
      );
    },
  );
});
