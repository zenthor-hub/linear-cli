import { ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import {
  ISSUE_THREAD_TARGET,
  REOPEN_THREAD,
  RESOLVE_THREAD,
  type ThreadTarget,
} from "../graphql/documents.ts";
import { credentialOptions } from "./shared.ts";

export function checkRoot(comment: ThreadTarget | null, id: string, issueId: string) {
  if (
    !comment ||
    !id.trim() ||
    comment.id !== id ||
    comment.issueId !== issueId ||
    comment.parentId !== null ||
    comment.archivedAt !== null
  )
    throw new ConfigError("Expected an active root comment on this issue. Check issue threads.");
  return comment;
}

export async function getThreadRoot(id: string, issueId: string, debug?: boolean) {
  const { comment } = await executeGraphql<{ comment: ThreadTarget | null }>(
    ISSUE_THREAD_TARGET,
    { id },
    await credentialOptions(debug),
  );
  return checkRoot(comment, id, issueId);
}

export async function setThreadResolution(
  issue: { id: string; identifier: string },
  id: string,
  resolve: boolean,
  options: { debug?: boolean; apply?: boolean },
) {
  const root = await getThreadRoot(id, issue.id, options.debug);
  const plan = {
    issue: { id: issue.id, identifier: issue.identifier },
    commentId: id,
    resolve,
    resolvedAt: root.resolvedAt,
  };
  if ((root.resolvedAt !== null) === resolve) return { ...plan, applied: false, unchanged: true };
  if (!options.apply) return { ...plan, applied: false, unchanged: false };
  const { result } = await executeGraphql<{ result: { success: boolean; comment: ThreadTarget } }>(
    resolve ? RESOLVE_THREAD : REOPEN_THREAD,
    { id },
    await credentialOptions(options.debug),
  );
  if (!result.success) throw new ConfigError("Linear did not confirm the thread change.");
  const updated = checkRoot(result.comment, id, issue.id);
  if ((updated.resolvedAt !== null) !== resolve)
    throw new ConfigError("Unexpected resolution state. Recheck issue threads.");
  return { ...plan, applied: true, unchanged: false, resolvedAt: updated.resolvedAt };
}
