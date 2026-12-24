import { describe, expect, test } from "vitest";

import {
  formatIssueAttachments,
  getIssueForRead,
  listIssueAttachments,
} from "../src/commands/issue-links.ts";
import { formatIssue } from "../src/commands/issues.ts";
import { ConfigError } from "../src/errors.ts";
import { issueLookupResponse, issueNode, withMockGraphql } from "./fixtures.ts";

const branch = "feature/stu-123-fix";
const match = { id: "i1", identifier: "STU-123", archivedAt: null, trashed: false };
const workspace = { organization: { urlKey: "mirelo" } };
const issueUrl = "https://linear.app/mirelo/issue/STU-123";

describe("read-only issue lookup", () => {
  test("looks up the branch with Linear and displays the current and previous identifiers", async () => {
    const node = issueNode({ previousIdentifiers: ["OLD-7", "MID-10"] });
    await withMockGraphql(
      [{ issueVcsBranchSearch: match }, issueLookupResponse(node)],
      async (requests) => {
        const issue = await getIssueForRead(undefined, { branch });
        expect(requests[0]?.query).toContain("issueVcsBranchSearch");
        expect(requests[0]?.variables).toEqual({ branchName: branch });
        expect(requests[1]?.variables).toEqual({
          teamKey: "STU",
          number: 123,
          includeArchived: false,
        });
        expect(requests[1]?.query).toContain("previousIdentifiers");
        expect(issue.previousIdentifiers).toEqual(["OLD-7", "MID-10"]);
        expect(formatIssue(issue)).toContain("Previous identifiers: OLD-7, MID-10");
        expect(formatIssue(issue)).toContain(`Branch: ${node.branchName}`);
      },
    );
  });

  test.each([null, { ...match, archivedAt: "2026-01-02" }, { ...match, trashed: true }])(
    "stops when the branch has no active issue (%j)",
    async (result) => {
      await withMockGraphql([{ issueVcsBranchSearch: result }], async (requests) => {
        await expect(getIssueForRead(undefined, { branch })).rejects.toThrow("No active issue");
        expect(requests).toHaveLength(1);
      });
    },
  );

  test("refuses a different issue if the branch target moved during lookup", async () => {
    await withMockGraphql(
      [{ issueVcsBranchSearch: match }, issueLookupResponse(issueNode({ id: "other" }))],
      async () => {
        await expect(getIssueForRead(undefined, { branch })).rejects.toThrow("different issue");
      },
    );
  });

  test("validates the workspace first and only sends the identifier, omitting URL secrets", async () => {
    await withMockGraphql([workspace, issueLookupResponse()], async (requests) => {
      const issue = await getIssueForRead(`${issueUrl}/private-slug/?signature=secret#comment`);
      expect(issue.identifier).toBe("STU-123");
      expect(requests[0]?.query).toContain("urlKey");
      expect(requests[1]?.variables).toEqual({
        teamKey: "STU",
        number: 123,
        includeArchived: false,
      });
      expect(JSON.stringify(requests)).not.toMatch(/private-slug|secret/);
    });
  });

  test("fails closed on workspace mismatch, including a changed workspace between requests", async () => {
    await withMockGraphql([workspace], async (requests) => {
      await expect(getIssueForRead("https://linear.app/other/issue/STU-123")).rejects.toThrow(
        "--profile",
      );
      expect(requests).toHaveLength(1);
    });
    const other = issueNode({ url: "https://linear.app/other/issue/STU-123" });
    await withMockGraphql([workspace, issueLookupResponse(other)], async () => {
      await expect(getIssueForRead(issueUrl)).rejects.toThrow("workspace");
    });
  });

  test("rejects malformed, ambiguous or missing references without a request", async () => {
    await withMockGraphql([], async (requests) => {
      for (const ref of [
        "https://linear.app.example/mirelo/issue/STU-123",
        "https://linear.app@evil.test/mirelo/issue/STU-123",
        "https://user:secret@linear.app/mirelo/issue/STU-123",
        "https://linear.app:9443/mirelo/issue/STU-123",
        "http://linear.app/mirelo/issue/STU-123",
        "https://linear.app/mirelo/document/STU-123",
        "https://linear.app/mirelo/issue/invalid",
        "https://linear.app/other/../mirelo/issue/STU-123",
        "https://linear.app/mirelo/issue/STU-123/%2e%2e",
      ]) {
        await expect(getIssueForRead(ref)).rejects.toThrow(
          /^Expected https:\/\/linear\.app\/<workspace>\/issue\/<identifier>\.$/,
        );
      }
      await expect(getIssueForRead(undefined)).rejects.toThrow(ConfigError);
      await expect(getIssueForRead("STU-123", { branch })).rejects.toThrow(ConfigError);
      await expect(getIssueForRead(undefined, { branch: " " })).rejects.toThrow(ConfigError);
      expect(requests).toHaveLength(0);
    });
  });

  test("keeps direct UUID reads on the existing lookup path", async () => {
    const id = "21e76984-76ad-4a14-8f62-120f4fb6711f";
    await withMockGraphql([{ issue: issueNode({ id }) }], async (requests) => {
      expect((await getIssueForRead(id)).id).toBe(id);
      expect(requests[0]?.variables).toEqual({ id });
    });
  });
});

const pr = "https://github.com/acme/widget.js/pull/42";
function page(urls: string[], endCursor: string | null = null) {
  return {
    issue: {
      attachments: {
        nodes: urls.map((url, index) => ({
          id: `a${index}`,
          url,
          sourceType: "github",
          createdAt: "2026-11-07T12:00:00Z",
          title: url,
          metadata: { token: "secret" },
        })),
        pageInfo: { hasNextPage: endCursor !== null, endCursor },
      },
    },
  };
}

describe("issue attachment discovery", () => {
  test("filters before limiting across pages and reports more PR links", async () => {
    await withMockGraphql(
      [
        { issueVcsBranchSearch: match },
        issueLookupResponse(),
        page(["https://github.com/acme/widget.js/issues/4"], "next"),
        page([`${pr}/?token=secret#files`, "https://github.com/acme/other/pull/8"], "unused"),
      ],
      async (requests) => {
        const result = await listIssueAttachments(undefined, { branch, githubPrs: true, limit: 1 });
        expect(result.hasMore).toBe(true);
        expect(result.attachments.map((a) => a.githubPullRequestUrl)).toEqual([pr]);
        expect(formatIssueAttachments(result)).toContain("more available");
        expect(requests.slice(2).map((r) => r.variables)).toEqual([
          { id: "i1", after: null },
          { id: "i1", after: "next" },
        ]);
        expect(requests[2]?.query).toContain("includeArchived: false");
        expect(requests[2]?.query).not.toMatch(/metadata|bodyData|subtitle|title/);
        expect(requests.every((r) => r.query.trim().startsWith("query"))).toBe(true);
      },
    );
  });

  test("excludes private paths, metadata and deceptive PR URLs from JSON and text", async () => {
    const urls = [
      "https://files.test/secret?sig=secret",
      "https://github.com.evil.test/acme/widget/pull/2",
      "https://secret@github.com/acme/widget/pull/2",
      "https://github.com/acme/../pull/2",
      "https://github.com/acme/widget/issues/2",
      "https://github.com/acme/widget/pull/2evil",
      "http://github.com/acme/widget/pull/2",
      "invalid",
    ];
    await withMockGraphql(
      [workspace, issueLookupResponse(), page([...urls, `${pr}#secret`])],
      async () => {
        const result = await listIssueAttachments(issueUrl);
        expect(result.issue).toEqual({ id: "i1", identifier: "STU-123" });
        expect(result.hasMore).toBe(false);
        expect(result.attachments).toHaveLength(urls.length + 1);
        expect(result.attachments.flatMap((a) => a.githubPullRequestUrl ?? [])).toEqual([pr]);
        for (const output of [JSON.stringify(result), formatIssueAttachments(result)]) {
          expect(output).toContain(pr);
          expect(output).not.toMatch(/secret|metadata|evil|invalid/);
        }
      },
    );
  });

  test("returns an empty list and rejects invalid limits before lookup", async () => {
    await withMockGraphql([issueLookupResponse(), page([])], async (requests) => {
      await expect(listIssueAttachments("STU-123", { limit: 0 })).rejects.toThrow("--limit");
      expect(requests).toHaveLength(0);
      const result = await listIssueAttachments("STU-123");
      expect(result.attachments).toEqual([]);
      expect(result.hasMore).toBe(false);
    });
  });

  test("fails on a stalled cursor instead of claiming a complete result", async () => {
    await withMockGraphql([issueLookupResponse(), page([], "same"), page([], "same")], async () => {
      await expect(listIssueAttachments("STU-123")).rejects.toThrow("pagination cursor");
    });
  });
});
