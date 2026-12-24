import { describe, expect, test, vi } from "vitest";

import {
  formatHistory,
  formatThreads,
  listHistory,
  listThreads,
} from "../src/commands/issue-activity.ts";
import { linkIssue } from "../src/commands/issue-links.ts";
import { setThreadResolution } from "../src/commands/issue-threads.ts";
import { commentOnIssue } from "../src/commands/issues.ts";
import { issueLookupResponse, rawGraphqlBody, withMockGraphql } from "./fixtures.ts";

const issue = { id: "i1", identifier: "STU-123" };
const ref = issue.identifier;
const lookup = issueLookupResponse();
const root = {
  id: "c",
  issueId: "i1",
  parentId: null,
  archivedAt: null,
  resolvedAt: null,
  body: "Question",
};
const resolved = { ...root, resolvedAt: "2026-01-01" };
function connection(nodes: unknown[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}
function attachments(url?: string, cursor?: string) {
  return { issue: { ...issue, attachments: connection(url ? [{ id: "a", url }] : [], cursor) } };
}
const pr = "https://github.com/Test/Repo/pull/42";
const url = "https://example.org/private?signature=secret#note";
const linked = { link: { success: true, attachment: { id: "a", issue } } };

describe("issue links", () => {
  test.each([
    "http://example.org",
    "https://secret@example.org",
    "https://:secret@example.org",
    "https://@example.org",
    "https://example.org\\@secret",
    "https://github.com/x/y/pull/0",
  ])("rejects unsafe input %s", async (value) => {
    await withMockGraphql([], async (requests) => {
      await expect(linkIssue(ref, value, { apply: true })).rejects.toThrow("Expected");
      expect(requests).toHaveLength(0);
    });
  });
  test("keeps a private URL out of the preview, output and diagnostics", async () => {
    const log = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      await withMockGraphql(
        [lookup, attachments(), lookup, attachments(), linked],
        async (requests) => {
          const preview = await linkIssue(ref, url);
          expect(preview).toMatchObject({ applied: false, target: "https://example.org" });
          expect(requests).toHaveLength(2);
          const result = await linkIssue(ref, url, { apply: true, debug: true });
          expect(result.applied).toBe(true);
          expect(requests.at(-1)?.query).toContain("attachmentLinkURL");
          expect(requests.at(-1)?.variables).toEqual({ issueId: "i1", url });
          expect(JSON.stringify([preview, result, log.mock.calls])).not.toMatch(
            /secret|private|#note/,
          );
        },
      );
    } finally {
      log.mockRestore();
    }
  });
  test("canonicalizes a PR and checks subsequent pages for duplicates", async () => {
    await withMockGraphql(
      [
        lookup,
        attachments(url, "next"),
        attachments(pr.toLowerCase() + "/#note"),
        lookup,
        attachments(),
        linked,
      ],
      async (requests) => {
        expect(await linkIssue(ref, pr + "?secret", { apply: true })).toMatchObject({
          duplicate: true,
          applied: false,
        });
        expect(requests[2]?.variables.after).toBe("next");
        expect(requests).toHaveLength(3);
        await linkIssue(ref, pr + "?secret", { apply: true });
        expect(requests.at(-1)?.query).toContain("attachmentLinkGitHubPR");
        expect(requests.at(-1)?.variables).toEqual({ issueId: "i1", url: pr });
      },
    );
  });
  test("refuses a different identifier before checking attachments", async () => {
    await withMockGraphql([lookup], async (requests) => {
      await expect(linkIssue("STU-999", url, { apply: true })).rejects.toThrow("does not match");
      expect(requests).toHaveLength(1);
    });
  });
  test("skips an existing generic URL", async () => {
    await withMockGraphql([lookup, attachments(url)], async (requests) => {
      expect(await linkIssue(ref, url, { apply: true })).toMatchObject({
        duplicate: true,
        applied: false,
        attachmentId: "a",
      });
      expect(requests).toHaveLength(2);
    });
  });
  test("stops on mismatched issue or incomplete attachment scan", async () => {
    for (const pages of [
      [{ issue: { id: "other" } }],
      [attachments(url, "n"), attachments(url, "n")],
    ]) {
      await withMockGraphql([lookup, ...pages], async (requests) => {
        await expect(linkIssue(ref, pr, { apply: true })).rejects.toThrow();
        expect(requests.some((r) => r.query.includes("mutation"))).toBe(false);
      });
    }
  });
  test("does not echo a mutation error containing a signed URL", async () => {
    await withMockGraphql(
      [lookup, attachments(), rawGraphqlBody({ errors: [{ message: url }] })],
      async () => {
        await expect(linkIssue(ref, url, { apply: true })).rejects.toThrow(
          /^Link request failed\. Check issue attachments before retrying\.$/,
        );
      },
    );
  });
});

describe("issue discussions", () => {
  test.each([
    null,
    { ...root, id: "other" },
    { ...root, issueId: "other" },
    { ...root, parentId: "parent" },
    { ...root, archivedAt: "yesterday" },
  ])("rejects an invalid thread %j", async (comment) => {
    await withMockGraphql([lookup, { comment }, { comment }], async (requests) => {
      await expect(commentOnIssue(ref, { body: "ok", replyTo: "c", apply: true })).rejects.toThrow(
        "root comment",
      );
      await expect(setThreadResolution(issue, "c", true, { apply: true })).rejects.toThrow(
        "root comment",
      );
      expect(requests.every((r) => !r.query.includes("mutation"))).toBe(true);
    });
  });
  test("previews and posts a reply with the verified parent", async () => {
    await withMockGraphql(
      [
        lookup,
        { comment: root },
        lookup,
        { comment: root },
        { commentCreate: { success: true, comment: { id: "reply", issue } } },
      ],
      async (requests) => {
        const options = { body: "ok", replyTo: "c" };
        const preview = await commentOnIssue(ref, options);
        expect(preview.input).toEqual({ body: "ok", issueId: "i1", parentId: "c" });
        expect(requests).toHaveLength(2);
        await commentOnIssue(ref, { ...options, apply: true });
        expect(requests.at(-1)?.variables).toEqual({ input: preview.input });
      },
    );
  });
  test.each([true, false])(
    "previews, applies and skips repeated resolution %s",
    async (resolve) => {
      const before = resolve ? root : resolved;
      const after = resolve ? resolved : root;
      await withMockGraphql(
        [
          { comment: before },
          { comment: before },
          { result: { success: true, comment: after } },
          { comment: after },
        ],
        async (requests) => {
          expect((await setThreadResolution(issue, "c", resolve, {})).applied).toBe(false);
          expect((await setThreadResolution(issue, "c", resolve, { apply: true })).applied).toBe(
            true,
          );
          expect(requests[2]?.query).toContain(resolve ? "commentResolve" : "commentUnresolve");
          expect((await setThreadResolution(issue, "c", resolve, { apply: true })).unchanged).toBe(
            true,
          );
          expect(requests).toHaveLength(4);
        },
      );
    },
  );
  test("paginates roots and replies independently", async () => {
    const reply = { ...root, id: "r", parentId: "c", body: "Answer" };
    await withMockGraphql(
      [
        lookup,
        {
          issue: {
            ...issue,
            comments: connection([{ ...root, children: connection([reply], "r1") }], "p1"),
          },
        },
        {
          issue: {
            ...issue,
            comments: connection([{ ...resolved, id: "c2", children: connection([]) }], "p2"),
          },
        },
        { comment: { ...root, children: connection([{ ...reply, id: "r2" }], "r3") } },
      ],
      async (requests) => {
        const data = await listThreads(ref, { limit: 2, replyLimit: 2 });
        expect(data.hasMore).toBe(true);
        expect(data.threads[0]?.hasMoreReplies).toBe(true);
        expect(data.threads[0]?.replies.map((r) => r.id)).toEqual(["r", "r2"]);
        expect(requests[2]?.variables.after).toBe("p1");
        expect(requests[3]?.variables).toEqual({ id: "c", after: "r1" });
        expect(formatThreads(data)).toMatch(/open[\s\S]*Answer[\s\S]*resolved/);
      },
    );
  });
  test("bounds history and shows actor and changed values", async () => {
    const page = (id: string) => ({
      issue: {
        ...issue,
        history: connection(
          [
            {
              id,
              actor: { name: "Ada" },
              fromPriority: 0,
              toPriority: 2,
              toState: { name: "Done" },
            },
          ],
          id,
        ),
      },
    });
    await withMockGraphql([lookup, page("a"), page("b")], async (requests) => {
      const data = await listHistory(ref, { limit: 2 });
      expect(data.hasMore).toBe(true);
      expect(requests[2]?.variables.after).toBe("a");
      expect(formatHistory(data)).toMatch(/Ada.*Done.*0 → 2/);
      expect(requests[1]?.query).not.toMatch(/changes|fromTitle|attachment/);
    });
    await expect(listHistory(ref, { limit: 501 })).rejects.toThrow("500");
  });
});
