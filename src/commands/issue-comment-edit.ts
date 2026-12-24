import { createHash } from "node:crypto";

import { CliError, ConfigError } from "../errors.ts";
import { executeGraphql } from "../graphql/client.ts";
import { COMMENT_EDIT_TARGET, COMMENT_UPDATE } from "../graphql/documents.ts";
import { unifiedDiff } from "../output/diff.ts";
import { credentialOptions, readTextInput } from "./shared.ts";

export type EditOptions = {
  body?: string;
  bodyFile?: string;
  review?: string;
  apply?: boolean;
  debug?: boolean;
};

type Entity = { id: string };
type Target = {
  viewer: Entity;
  organization: Entity;
  comment:
    | (Entity & {
        issueId: string | null;
        issue:
          | (Entity & { identifier: string; archivedAt: string | null; trashed: boolean | null })
          | null;
        user: Entity | null;
        botActor: unknown;
        externalUser: unknown;
        externalThread: unknown;
        syncedWith: Entity[] | null;
        archivedAt: string | null;
        updatedAt: string;
        editedAt: string | null;
        body: string;
      })
    | null;
};

export async function editComment(ref: string, id: string, options: EditOptions) {
  if (!id.trim() || !ref.trim()) throw new ConfigError("Issue and comment ID are required.");
  if (options.apply && !options.review)
    throw new ConfigError("Provide --review from the dry run before applying.");
  const body = await readTextInput(options.body, options.bodyFile, {
    inline: "body",
    file: "body-file",
  });
  if (!body?.trim())
    throw new ConfigError("Provide non-empty Markdown with --body or --body-file.");

  const auth = { ...(await credentialOptions(options.debug)), refreshOnUnauthorized: false };
  async function readTarget() {
    const { viewer, organization, comment } = await executeGraphql<Target>(
      COMMENT_EDIT_TARGET,
      { id },
      auth,
    );
    const issue = comment?.issue;
    if (
      !comment ||
      comment.id !== id ||
      !issue?.id ||
      issue.id !== comment.issueId ||
      ![issue.identifier, issue.id].some((value) => value.toLowerCase() === ref.toLowerCase())
    )
      throw new ConfigError("Comment does not match the requested issue and comment ID.");
    if (issue.archivedAt !== null || issue.trashed || comment.archivedAt !== null)
      throw new ConfigError(
        "Cannot edit archived comments or comments on archived or trashed issues.",
      );
    if (
      comment.externalThread !== null ||
      comment.externalUser !== null ||
      (comment.syncedWith !== null &&
        (!Array.isArray(comment.syncedWith) || comment.syncedWith.length))
    )
      throw new ConfigError("Cannot edit a synced comment. Check the original service.");
    if (
      !organization?.id ||
      !viewer?.id ||
      comment.user?.id !== viewer.id ||
      comment.botActor !== null
    )
      throw new ConfigError("Only your own issue comments can be edited.");
    if (!comment.updatedAt || typeof comment.body !== "string")
      throw new ConfigError("Cannot verify comment content or timestamp.");
    const target = {
      workspaceId: organization.id,
      authorId: viewer.id,
      issue: { id: issue.id, identifier: issue.identifier },
      commentId: id,
    };
    return { target, comment };
  }

  const { target, comment } = await readTarget();
  const review = createHash("sha256")
    .update(JSON.stringify([target, comment.updatedAt, comment.body, body]))
    .digest("hex");
  if (options.review !== undefined && options.review !== review)
    throw new ConfigError(
      "Comment, account or proposed edit changed. Nothing written. Review a new dry run.",
    );
  const preview = { ...target, readUpdatedAt: comment.updatedAt, unchanged: comment.body === body };
  if (!options.apply || preview.unchanged)
    return { ...preview, applied: false as const, review, diff: unifiedDiff(comment.body, body) };

  const { commentUpdate } = await executeGraphql<{
    commentUpdate: { success: boolean; comment: Entity | null };
  }>(COMMENT_UPDATE, { id, input: { body } }, auth).catch((cause: unknown) => {
    throw new CliError("Edit outcome uncertain. Check the comment before retrying.", { cause });
  });
  if (commentUpdate?.success !== true || commentUpdate.comment?.id !== id)
    throw new CliError("Linear did not confirm the edit. Check the comment before retrying.");

  // The mutation was acknowledged. Record the target even if verification fails.
  function readbackError(message: string) {
    return Object.assign(new CliError(message), {
      details: { ...target, applied: true, readbackConfirmed: false },
    });
  }
  const saved = await readTarget().catch(() => {
    throw readbackError("Edit submitted but readback failed. Check the comment before retrying.");
  });
  if (
    saved.target.authorId !== target.authorId ||
    saved.target.workspaceId !== target.workspaceId ||
    saved.target.issue.id !== target.issue.id ||
    !saved.comment.editedAt
  )
    throw readbackError(
      "Edit submitted but readback did not match. Check the comment before retrying.",
    );
  if (saved.comment.body !== body) {
    const diff = unifiedDiff(body, saved.comment.body, { from: "requested", to: "readback" });
    throw readbackError(
      `Linear accepted the edit but the readback text differs. Check the comment before retrying.\n${diff}`,
    );
  }
  return {
    ...preview,
    applied: true as const,
    updatedAt: saved.comment.updatedAt,
    editedAt: saved.comment.editedAt,
  };
}

export function formatCommentEdit(data: Awaited<ReturnType<typeof editComment>>) {
  const label = `comment ${data.commentId} on ${data.issue.identifier}`;
  if (data.applied) return `Edited ${label}. Latest edit reported by Linear: ${data.editedAt}.`;
  if (data.unchanged) return `No change to ${label}.`;
  return [
    `Dry run: ${label} by ${data.authorId} (updated ${data.readUpdatedAt})`,
    data.diff,
    `To apply, repeat with --review ${data.review} --apply`,
  ].join("\n");
}
