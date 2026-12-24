import { afterEach, expect, test, vi } from "vitest";

import * as config from "../src/config.ts";
import { executeGraphql } from "../src/graphql/client.ts";
import { COMMENT_CREATE, ISSUE_UPDATE, PROJECT_CREATE } from "../src/graphql/documents.ts";

const credential: config.Credential = {
  source: "store",
  kind: "apiKey",
  profile: "test",
  raw: "test",
  authorizationHeader: "test",
};
const query = "query Read { viewer { id } }";

function mockRequests(status: number) {
  const refresh = vi.spyOn(config, "resolveCredential").mockResolvedValue(credential);
  const post = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({}, { status, headers: { "retry-after": "0.001" } }))
    .mockResolvedValue(Response.json({ data: { ok: true } }));
  vi.stubGlobal("fetch", post);
  return { post, refresh };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ["issue update", ISSUE_UPDATE, 401],
  ["project create", PROJECT_CREATE, 401],
  ["comment create", COMMENT_CREATE, 401],
  ["mixed raw document", query + ISSUE_UPDATE, 401],
  ["rate limit", ISSUE_UPDATE, 429],
  ["server error", ISSUE_UPDATE, 503],
] as const)("sends a mutation only once on failure (%s)", async (_, document, status) => {
  const { post, refresh } = mockRequests(status);
  await expect(executeGraphql(document, {}, { credential })).rejects.toMatchObject({
    type: "LinearHttpError",
    status,
  });
  expect(post).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});

test.each([401, 429, 503])("retries a query after HTTP %i", async (status) => {
  const { post, refresh } = mockRequests(status);
  await expect(executeGraphql(query, {}, { credential })).resolves.toEqual({ ok: true });
  expect(post).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

test("respects disabled query refresh on HTTP 401", async () => {
  const { post, refresh } = mockRequests(401);
  await expect(
    executeGraphql(query, {}, { credential, refreshOnUnauthorized: false }),
  ).rejects.toMatchObject({ status: 401 });
  expect(post).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});
