import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { editComment, formatCommentEdit } from "../src/commands/issue-comment-edit.ts";
import * as config from "../src/config.ts";
import { mockFetch, withMockGraphql } from "./fixtures.ts";

const ref = "STU-123";
const id = "c1";
const body = "**Done**\n- Reviewed";
const viewer = { id: "me" };
const issue = { id: "i1", identifier: ref, archivedAt: null, trashed: false };
const comment = {
  id,
  issue,
  issueId: issue.id,
  user: viewer,
  archivedAt: null,
  botActor: null,
  externalThread: null,
  externalUser: null,
  syncedWith: [],
  body: "Pending",
  updatedAt: "2026-01-01T10:00:00Z",
  editedAt: null,
};
const target = { viewer, organization: { id: "org" }, comment };
const success = { commentUpdate: { success: true, comment: { id } } };
const now = "2026-01-01T11:00:00Z";
const saved = { ...target, comment: { ...comment, body, editedAt: now, updatedAt: now } };

async function preview() {
  const result = await editComment(ref, id, { body });
  if (result.applied) throw new Error("Unexpected write");
  return result;
}

test("previews Markdown from file, applies only the body and confirms the edit timestamp", async () => {
  const dir = await mkdtemp(join(tmpdir(), "comment-"));
  const bodyFile = join(dir, "comment.md");
  try {
    await writeFile(bodyFile, body);
    await withMockGraphql([target, target, success, saved], async (requests) => {
      const plan = await editComment(ref, id, { bodyFile });
      if (plan.applied) throw new Error("Unexpected write");
      expect(requests).toHaveLength(1);
      expect(plan.diff).toContain("-Pending\n+**Done**\n+- Reviewed");
      expect(formatCommentEdit(plan)).toContain(`--review ${plan.review} --apply`);
      const result = await editComment(ref, id, { bodyFile, review: plan.review, apply: true });
      expect(requests).toHaveLength(4);
      expect(requests[2]?.query).toContain("commentUpdate(");
      expect(requests[2]?.query).not.toContain("skipEditedAt");
      expect(requests[2]?.variables).toEqual({ id, input: { body } });
      expect(requests[3]).toEqual(requests[0]);
      expect(result).toMatchObject({ applied: true, editedAt: now, updatedAt: now });
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("never refreshes or replays a reviewed comment mutation on 401", async () => {
  const credential = vi.spyOn(config, "resolveCredential").mockResolvedValue({
    source: "store",
    kind: "apiKey",
    raw: "test",
    authorizationHeader: "test",
  });
  const original = globalThis.fetch;
  let writes = 0;
  try {
    globalThis.fetch = mockFetch(async (_, init) => {
      if (JSON.parse(String(init?.body)).query.includes("mutation")) {
        writes++;
        return Response.json({}, { status: 401 });
      }
      return Response.json({ data: target });
    });
    const { review } = await preview();
    await expect(editComment(ref, id, { body, review, apply: true })).rejects.toThrow(
      /before retrying/,
    );
    expect(writes).toBe(1);
    expect(credential).toHaveBeenCalledTimes(2);
  } finally {
    globalThis.fetch = original;
    credential.mockRestore();
  }
});

test("rejects blank, ambiguous and unreviewed edits before lookup", async () => {
  await withMockGraphql([], async (requests) => {
    for (const options of [{}, { body: " \n" }, { body, bodyFile: "x" }, { body, apply: true }])
      await expect(editComment(ref, id, options)).rejects.toThrow();
    expect(requests).toHaveLength(0);
  });
});

test("skips unchanged content even with apply", async () => {
  await withMockGraphql([target, target], async (requests) => {
    const options = { body: comment.body };
    const plan = await editComment(ref, id, options);
    if (plan.applied) throw new Error("Unexpected write");
    expect(
      await editComment(ref, id, { ...options, apply: true, review: plan.review }),
    ).toMatchObject({ unchanged: true, applied: false });
    expect(requests).toHaveLength(2);
  });
});

test.each([
  { id: "different" },
  { issueId: "other" },
  { issue: null },
  { issue: { ...issue, identifier: "STU-124" } },
  { user: null },
  { user: { id: "other" } },
  { botActor: { id: "bot" } },
  { archivedAt: now },
  { issue: { ...issue, archivedAt: now } },
  { issue: { ...issue, trashed: true } },
  { externalThread: { id: "thread" } },
  { externalUser: { id: "external" } },
  { syncedWith: [{ id: "slack" }] },
])("refuses unsafe target %j", async (change) => {
  await withMockGraphql([{ ...target, comment: { ...comment, ...change } }], async (requests) => {
    await expect(preview()).rejects.toThrow(/issue|synced|archived/);
    expect(requests).toHaveLength(1);
  });
});

test.each([
  [{ ...target, comment: { ...comment, updatedAt: now } }, body],
  [{ ...target, comment: { ...comment, body: "changed" } }, body],
  [{ ...target, viewer: { id: "other" }, comment: { ...comment, user: { id: "other" } } }, body],
  [{ ...target, organization: { id: "other" } }, body],
  [
    { ...target, comment: { ...comment, issueId: "other", issue: { ...issue, id: "other" } } },
    body,
  ],
  [target, "changed draft"],
] as const)("rejects a stale review %#", async (fresh, draft) => {
  await withMockGraphql([target, fresh], async (requests) => {
    const { review } = await preview();
    await expect(editComment(ref, id, { body: draft, review, apply: true })).rejects.toThrow(
      "Review a new dry run",
    );
    expect(requests).toHaveLength(2);
  });
});

test.each([
  [{ commentUpdate: { success: false } }],
  [{ commentUpdate: { success: true, comment: { id: "other" } } }],
  [success, target],
  [success, { ...saved, comment: { ...saved.comment, body: body + "\n" } }],
  [success, { ...saved, comment: { ...saved.comment, editedAt: null } }],
  [success, { ...saved, comment: null }],
])(
  "does not claim success after a failed mutation or mismatched readback %#",
  async (mutation, readback = undefined) => {
    await withMockGraphql([target, target, mutation, readback], async (requests) => {
      const { review } = await preview();
      await expect(editComment(ref, id, { body, review, apply: true })).rejects.toThrow(
        "before retrying",
      );
      expect(requests.filter((r) => r.query.includes("mutation"))).toHaveLength(1);
    });
  },
);
