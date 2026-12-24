import { expect, test, vi } from "vitest";

import {
  archiveNotification,
  formatNotification,
  formatNotificationsList,
  getNotification,
  getUnreadCount,
  listNotifications,
  markNotificationsRead,
  unarchiveNotification,
  updateNotification,
} from "../src/commands/notifications/index.ts";
import * as config from "../src/config.ts";
import { LinearGraphqlError, LinearHttpError } from "../src/errors.ts";
import { mockFetch, rawGraphqlBody, withMockGraphql } from "./fixtures.ts";

const missingTitle = {
  message: 'Cannot query field "title" on type "Notification". Did you mean "type"?',
  extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
};
const missingCount = { message: 'Cannot query field "notificationsUnreadCount" on type "Query".' };
const pr = {
  id: "n1",
  type: "pullRequestCommented",
  category: "reviews",
  pullRequestId: "pr1",
  createdAt: "2026-07-01T00:00:00Z",
};
const normalized = {
  ...pr,
  title: null,
  subtitle: null,
  url: null,
  inboxUrl: null,
  pullRequest: null,
};

test("list retains filters and pagination after a single compatibility fallback", async () => {
  await withMockGraphql(
    [
      rawGraphqlBody({
        errors: [
          missingTitle,
          { message: 'Cannot query field "pullRequest" on type "PullRequestNotification".' },
        ],
      }),
      {
        notifications: {
          nodes: [{ ...pr, readAt: pr.createdAt }],
          pageInfo: { hasNextPage: true, endCursor: "next" },
        },
      },
      { notifications: { nodes: [pr], pageInfo: { hasNextPage: false, endCursor: null } } },
    ],
    async (requests) => {
      const nodes = await listNotifications({ unread: true, limit: 1, type: pr.type });
      expect(nodes).toEqual([normalized]);
      expect(formatNotificationsList(nodes).rows[0]).toMatchObject({
        title: "(unavailable)",
        linked: "PR pr1",
      });
      expect(requests[0]?.query).toContain("inboxUrl");
      expect(requests[1]?.variables).toEqual(requests[0]?.variables);
      expect(requests[1]?.query).not.toContain("inboxUrl");
      expect(requests[1]?.query).toContain("pullRequestId");
      expect(requests[2]?.query).toEqual(requests[1]?.query);
      expect(requests[2]?.variables.after).toBe("next");
    },
  );
});

test("get accepts HTTP 400 validation errors and renders missing data explicitly", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ errors: [missingTitle] }, { status: 400 }))
    .mockResolvedValueOnce(Response.json({ data: { notification: pr } }));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("LINEAR_API_KEY", "lin_api_test");
  try {
    const node = await getNotification("n1");
    expect(node).toEqual(normalized);
    expect(formatNotification(node)).toContain("url: (unavailable)");
    expect(formatNotification(node)).not.toContain("undefined");
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test.each([
  { errors: [missingTitle, { message: "Unauthorized" }] },
  { errors: [missingTitle], data: { notification: null } },
  { errors: [{ ...missingTitle, path: ["notification"] }] },
  { errors: [{ ...missingTitle, extensions: { code: "FORBIDDEN" } }] },
  { errors: [{ message: 'Cannot query field "title" on type "Issue".' }] },
])("get propagates mixed, execution and unrelated errors without fallback %#", async (body) => {
  await withMockGraphql([rawGraphqlBody(body)], async (requests) => {
    await expect(getNotification("n1")).rejects.toBeInstanceOf(LinearGraphqlError);
    expect(requests).toHaveLength(1);
  });
});

test("only a missing count field yields unsupported, without estimating a count", async () => {
  await withMockGraphql(
    [
      rawGraphqlBody({ errors: [missingCount] }),
      rawGraphqlBody({ errors: [missingCount, { message: "Forbidden" }] }),
    ],
    async (requests) => {
      await expect(getUnreadCount()).rejects.toThrow(/unsupported.*notificationsUnreadCount/);
      await expect(getUnreadCount()).rejects.toBeInstanceOf(LinearGraphqlError);
      expect(requests).toHaveLength(2);
    },
  );
});

test("single, batch and archive writes request compatible fields once and preserve null entities", async () => {
  await withMockGraphql(
    [
      { notificationUpdate: { success: true, notification: pr } },
      { notificationMarkReadAll: { success: true, notifications: [pr] } },
      { notificationArchive: { success: true, entity: pr } },
      { notificationUnarchive: { success: true, entity: null } },
    ],
    async (requests) => {
      expect((await updateNotification("n1", { read: true, apply: true })).notification).toEqual(
        normalized,
      );
      expect((await markNotificationsRead({ id: "n1", apply: true })).notifications).toEqual([
        normalized,
      ]);
      expect((await archiveNotification("n1", { apply: true })).notification).toEqual(normalized);
      expect((await unarchiveNotification("n1", { apply: true })).notification).toBeNull();
      expect(requests).toHaveLength(4);
      for (const { query } of requests) {
        expect(query).toContain("pullRequestId");
        expect(query).not.toContain("inboxUrl");
      }
    },
  );
});

test.each([400, 401, 503])(
  "never refresh or retry a notification write on HTTP %i",
  async (status) => {
    const credential = vi.spyOn(config, "resolveCredential").mockResolvedValue({
      source: "store",
      kind: "apiKey",
      raw: "test",
      authorizationHeader: "test",
    });
    const original = globalThis.fetch;
    let writes = 0;
    try {
      globalThis.fetch = mockFetch(async () => {
        writes++;
        return Response.json({ errors: [missingTitle] }, { status });
      });
      await expect(updateNotification("n1", { read: true, apply: true })).rejects.toBeInstanceOf(
        LinearHttpError,
      );
      expect(writes).toBe(1);
      expect(credential).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = original;
      credential.mockRestore();
    }
  },
);
