import { Command } from "commander";
import { describe, expect, test, vi } from "vitest";

import { addInitiativeCommands } from "../src/cli/initiatives.ts";
import { addGlobalOptions } from "../src/cli/shared.ts";
import { getInitiative, initiativeProjects, listInitiatives } from "../src/commands/initiatives.ts";
import { withMockGraphql } from "./fixtures.ts";

const id = "11111111-2222-4333-8444-555555555555";
const initiative = {
  id,
  name: "Platform",
  status: "Active",
  owner: null,
  priority: 2,
  health: null,
  targetDate: "2027-03-31",
  targetDateResolution: "quarter",
  url: "https://example.org/platform",
};
function page(nodes: unknown[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}

async function cli(...args: string[]) {
  const program = addGlobalOptions(new Command());
  addInitiativeCommands(program);
  const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  try {
    await program.parseAsync(["initiative", ...args], { from: "user" });
    return String(output.mock.calls[0]?.[0]);
  } finally {
    output.mockRestore();
  }
}

describe("initiative reporting", () => {
  test("lists a bounded page with continuation and preserves date precision", async () => {
    const initiatives = page([initiative], "next");
    await withMockGraphql([{ initiatives }], async (requests) => {
      expect(
        JSON.parse(await cli("list", "--after", "start", "--limit", "1", "--json")),
      ).toMatchObject({
        operation: "initiative.list",
        data: [initiative],
        pageInfo: initiatives.pageInfo,
      });
      expect(requests[0]?.variables).toEqual({ first: 1, after: "start" });
      expect(requests[0]?.query).toContain("targetDateResolution");
    });
  });
  test("renders nullable fields for a direct lookup", async () => {
    await withMockGraphql([{ initiative }], async (requests) => {
      expect(await cli("get", id)).toContain("quarter");
      expect(requests[0]?.variables).toEqual({ id });
    });
  });
  test("requires a unique exact name across pages", async () => {
    await withMockGraphql(
      [
        { initiatives: page([initiative], "next") },
        { initiatives: page([{ ...initiative, id: "other" }]) },
      ],
      async (requests) => {
        await expect(getInitiative(initiative.name)).rejects.toThrow("Ambiguous");
        expect(requests[1]?.variables).toEqual({
          first: 1,
          after: "next",
          filter: { name: { eq: initiative.name } },
        });
      },
    );
  });
  test("rejects inaccessible and mismatched results", async () => {
    await withMockGraphql(
      [
        { initiative: null },
        { initiative: { ...initiative, id: "other" } },
        { initiatives: page([initiative]) },
      ],
      async () => {
        await expect(getInitiative(id)).rejects.toThrow("inaccessible");
        await expect(getInitiative(id)).rejects.toThrow("not found");
        await expect(getInitiative("platform")).rejects.toThrow("different name");
      },
    );
  });
  test.each([false, true])(
    "sets and reports includeSubInitiatives=%s on every page",
    async (includeSubInitiatives) => {
      const projects = (name: string, cursor: string) => ({
        initiative: { id, projects: page([{ name }], cursor) },
      });
      await withMockGraphql(
        [{ initiatives: page([initiative]) }, projects("A", "mid"), projects("B", "end")],
        async (requests) => {
          const flags = includeSubInitiatives ? ["--include-sub-initiatives"] : [];
          expect(
            JSON.parse(
              await cli(
                "projects",
                initiative.name,
                "--limit",
                "2",
                "--after",
                "start",
                "--json",
                ...flags,
              ),
            ),
          ).toMatchObject({
            operation: "initiative.projects",
            data: [{ name: "A" }, { name: "B" }],
            includeSubInitiatives,
            pageInfo: { hasNextPage: true, endCursor: "end" },
          });
          expect(requests.slice(1).map((r) => r.variables)).toEqual([
            { id, first: 2, after: "start", includeSubInitiatives },
            { id, first: 1, after: "mid", includeSubInitiatives },
          ]);
          expect(requests[1]?.query).toContain("includeSubInitiatives: $includeSubInitiatives");
        },
      );
    },
  );
  test("shows the scope even when no projects are visible", async () => {
    await withMockGraphql(
      [{ initiative }, { initiative: { id, projects: page([]) } }],
      async () => {
        expect(await cli("projects", id)).toContain("Direct projects only");
      },
    );
  });
  test("rejects changed identity during pagination", async () => {
    await withMockGraphql(
      [
        { initiative },
        { initiative: { id, projects: page([], "mid") } },
        { initiative: { id: "other", projects: page([]) } },
      ],
      async () => {
        await expect(initiativeProjects(id)).rejects.toThrow("changed identity");
      },
    );
  });
  test("rejects malformed rows before listing or resolving names", async () => {
    const result = { initiatives: { ...page([]), nodes: "x" } };
    await withMockGraphql([result, result], async () => {
      await expect(listInitiatives()).rejects.toThrow("pagination metadata");
      await expect(getInitiative("Platform")).rejects.toThrow("pagination metadata");
    });
  });
  test("checks paging options before lookup", async () => {
    await withMockGraphql([], async () => {
      await expect(initiativeProjects(id, { after: " " })).rejects.toThrow("--after");
      await expect(listInitiatives({ limit: 0 })).rejects.toThrow("--limit");
    });
  });
  test.each(["start", " ", null, 42])(
    "rejects invalid continuation %s even at the limit",
    async (endCursor) => {
      await withMockGraphql(
        [{ initiatives: { nodes: [initiative], pageInfo: { hasNextPage: true, endCursor } } }],
        async () => {
          await expect(listInitiatives({ limit: 1, after: "start" })).rejects.toThrow(
            "pagination cursor",
          );
        },
      );
    },
  );
});
