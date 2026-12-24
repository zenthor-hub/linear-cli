import { LinearGraphqlError, LinearHttpError, type GraphqlError } from "../../errors.ts";
import type { Notification } from "../../graphql/documents.ts";

const presentationField =
  /^Cannot query field (?:"(?:title|subtitle|url|inboxUrl)" on type "Notification"|"pullRequest" on type "PullRequestNotification")\./;
const countField = /^Cannot query field "notificationsUnreadCount" on type "Query"\./;

// Linear can report validation errors in a 200 or 400 response. Never mask
// execution errors, partial results or unrelated failures in the same response.
export function rejectsNotificationFields(
  error: unknown,
  selection: "presentation" | "count",
): boolean {
  const body =
    error instanceof LinearGraphqlError
      ? error
      : error instanceof LinearHttpError && error.status === 400
        ? error.body
        : null;
  if (
    !body ||
    typeof body !== "object" ||
    ("data" in body && body.data != null) ||
    !("errors" in body) ||
    !Array.isArray(body.errors) ||
    !body.errors.length
  )
    return false;
  const pattern = selection === "count" ? countField : presentationField;
  return body.errors.every((entry: GraphqlError) => {
    const code = (entry?.extensions as { code?: unknown } | undefined)?.code;
    return (
      !entry?.path &&
      (code === undefined || code === "GRAPHQL_VALIDATION_FAILED") &&
      typeof entry?.message === "string" &&
      pattern.test(entry.message)
    );
  });
}

export async function readNotifications<T>(
  rich: string,
  compatible: string,
  read: (query: string) => Promise<T>,
): Promise<T> {
  try {
    return await read(rich);
  } catch (error) {
    if (!rejectsNotificationFields(error, "presentation")) throw error;
    return read(compatible);
  }
}

export function normalizeNotification(node: Notification): Notification {
  return {
    ...node,
    title: node.title ?? null,
    subtitle: node.subtitle ?? null,
    url: node.url ?? null,
    inboxUrl: node.inboxUrl ?? null,
    ...(node.pullRequestId ? { pullRequest: node.pullRequest ?? null } : {}),
  };
}
