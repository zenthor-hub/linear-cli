import { Command } from "commander";
import { describe, expect, test, vi } from "vitest";

import { addIssueActivity } from "../src/cli/issue-activity.ts";
import { formatIssuesByPr, listIssuesByPr } from "../src/commands/issue-activity.ts";
import { withMockGraphql } from "./fixtures.ts";

const url = "https://github.com/Org/repo.name/pull/42";
function link(attachmentId: string, number: number) {
  return {
    attachmentId,
    issue: {
      id: `i${number}`,
      identifier: `STU-${number}`,
      title: "Export",
      team: { key: "STU" },
      state: { name: "Done" },
      archivedAt: null,
      trashed: false,
    },
  };
}
function page(nodes: ReturnType<typeof link>[], endCursor: unknown = null, hasNextPage = true) {
  return { attachmentsForURL: { nodes, pageInfo: { hasNextPage, endCursor } } };
}

describe("issue by-pr", () => {
  test("resumes by attachment and preserves repeated issues across pages", async () => {
    const links = [link("a", 1), link("b", 1), link("c", 2)];
    await withMockGraphql(
      [page(links.slice(0, 1), "next"), page(links.slice(1), "last")],
      async (requests) => {
        const cmd = new Command().option("--json");
        addIssueActivity(cmd);
        const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
        try {
          await cmd.parseAsync(
            ["by-pr", url + "/?token=secret#private", "--after", "start", "--limit", "3", "--json"],
            { from: "user" },
          );
          const result = JSON.parse(String(output.mock.calls[0]?.[0]));
          expect(result).toEqual({
            ok: true,
            operation: "issue.by-pr",
            data: links,
            pageInfo: { hasNextPage: true, endCursor: "last" },
          });
          expect(formatIssuesByPr({ nodes: links, pageInfo: result.pageInfo })).toContain(
            "--after last",
          );
        } finally {
          output.mockRestore();
        }
        expect(requests.map((r) => r.variables)).toEqual([
          { url, after: "start", first: 3 },
          { url, after: "next", first: 2 },
        ]);
        expect(requests[0]?.query).toContain("attachmentsForURL");
        expect(requests[0]?.query).not.toMatch(/secret|private|metadata/);
      },
    );
  });
  test("reports an empty visible page", async () => {
    await withMockGraphql([page([], null, false)], async () => {
      const result = await listIssuesByPr(url);
      expect(result.nodes).toEqual([]);
      expect(formatIssuesByPr(result)).toContain("No visible attachments");
    });
  });
  test("rejects unsafe URLs and invalid options before requesting data", async () => {
    await withMockGraphql([], async (requests) => {
      for (const bad of [
        url + "x",
        url + "/files",
        url.replace("42", "0"),
        url.replace("https", "http"),
        url.replace("Org", ".."),
        url.replace("repo.name", "."),
        url.replace("github.com", "user:secret@github.com"),
        url.replace("github.com", "github.com.example"),
      ]) {
        await expect(listIssuesByPr(bad)).rejects.toThrow(
          /^Expected https:\/\/github\.com\/<owner>\/<repo>\/pull\/<positive-number>\.$/,
        );
      }
      for (const opts of [{ after: " " }, { limit: 0 }, { limit: 501 }])
        await expect(listIssuesByPr(url, opts)).rejects.toThrow();
      expect(requests).toHaveLength(0);
    });
  });
  test.each([null, " ", "start", 123])(
    "rejects invalid continuation %j even at the limit",
    async (cursor) => {
      await withMockGraphql([page([link("a", 1)], cursor)], async () => {
        await expect(listIssuesByPr(url, { after: "start", limit: 1 })).rejects.toThrow(
          "pagination cursor",
        );
      });
    },
  );
  test("rejects a malformed attachment list instead of returning characters", async () => {
    const attachmentsForURL = { ...page([], null, false).attachmentsForURL, nodes: "x" };
    await withMockGraphql([{ attachmentsForURL }], async () => {
      await expect(listIssuesByPr(url)).rejects.toThrow("pagination metadata");
    });
  });
  test("stops a cursor cycle", async () => {
    await withMockGraphql([page([], "one"), page([], "two"), page([], "one")], async () => {
      await expect(listIssuesByPr(url)).rejects.toThrow("pagination cursor");
    });
  });
});
