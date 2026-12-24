import type { Command } from "commander";

import {
  formatHistory,
  formatIssuesByPr,
  listIssuesByPr,
  formatReplies,
  formatThreads,
  listHistory,
  listReplies,
  listThreads,
} from "../commands/issue-activity.ts";
import {
  editComment,
  formatCommentEdit,
  type EditOptions,
} from "../commands/issue-comment-edit.ts";
import { linkIssue } from "../commands/issue-links.ts";
import { setThreadResolution } from "../commands/issue-threads.ts";
import { getIssueTarget } from "../commands/issues.ts";
import { globals, run } from "./shared.ts";

type PageOptions = { after?: string; limit?: number };
type ThreadOptions = PageOptions & { replyLimit?: number };

function addIssueLinks(issue: Command) {
  issue
    .command("by-pr")
    .description("Find visible issue attachments for a GitHub pull request URL")
    .argument("<url>")
    .option("--after <cursor>", "resume after an attachment")
    .option("--limit <n>", "max attachments (default 50, maximum 500)", Number)
    .action(async function (this: Command, url: string, opts: PageOptions) {
      const g = globals(this);
      await run(
        "issue.by-pr",
        g,
        () => listIssuesByPr(url, { ...opts, debug: g.debug }),
        formatIssuesByPr,
        (operation, { nodes, pageInfo }) => ({ ok: true, operation, data: nodes, pageInfo }),
      );
    });

  issue
    .command("link")
    .description("Link a GitHub pull request or HTTPS URL (dry-run unless --apply)")
    .argument("<issue>")
    .argument("<url>")
    .option("--apply", "create the link")
    .action(async function (this: Command, ref: string, url: string, opts: { apply?: boolean }) {
      const g = globals(this);
      await run(
        "issue.link",
        g,
        () => linkIssue(ref, url, { ...opts, debug: g.debug }),
        (data) => {
          const target = `${data.target} on ${data.issue.identifier}`;
          if (data.duplicate) return `Already linked ${target}`;
          return data.applied
            ? `Linked ${target}`
            : `Dry run: would link ${target}. Re-run with --apply to execute.`;
        },
      );
    });
}

export function addIssueActivity(issue: Command) {
  addIssueLinks(issue);

  issue
    .command("threads")
    .description("List root comments, resolution status and replies")
    .argument("<issue>")
    .option("--after <cursor>", "resume after a root comment")
    .option("--limit <n>", "max threads (default 50)", Number)
    .option("--reply-limit <n>", "max replies per thread (default 50)", Number)
    .action(async function (this: Command, ref: string, opts: ThreadOptions) {
      const g = globals(this);
      await run(
        "issue.threads",
        g,
        () => listThreads(ref, { ...opts, debug: g.debug }),
        formatThreads,
      );
    });

  issue
    .command("replies")
    .description("List replies to a root issue comment")
    .argument("<comment-id>", "root comment ID")
    .option("--after <cursor>", "resume after a reply")
    .option("--limit <n>", "max replies (default 50)", Number)
    .action(async function (this: Command, id: string, opts: PageOptions) {
      const g = globals(this);
      await run(
        "issue.replies",
        g,
        () => listReplies(id, { ...opts, debug: g.debug }),
        formatReplies,
        (operation, { nodes, pageInfo }) => ({ ok: true, operation, data: nodes, pageInfo }),
      );
    });

  issue
    .command("edit-comment")
    .description("Preview or apply an edit to your own issue comment")
    .argument("<issue>")
    .argument("<comment-id>")
    .option("--body <markdown>", "replacement Markdown")
    .option("--body-file <path>", "replacement Markdown file or - for stdin")
    .option("--review <hash>", "review hash from the dry run")
    .option("--apply", "apply the reviewed edit")
    .action(async function (this: Command, ref: string, id: string, opts: EditOptions) {
      const g = globals(this);
      await run(
        "issue.edit-comment",
        g,
        () => editComment(ref, id, { ...opts, debug: g.debug }),
        formatCommentEdit,
      );
    });

  for (const action of ["resolve", "reopen"]) {
    issue
      .command(`${action}-thread`)
      .description(`${action} an issue thread (dry-run unless --apply)`)
      .argument("<issue>")
      .argument("<comment-id>", "root comment ID")
      .option("--apply", `${action} the thread`)
      .action(async function (this: Command, ref: string, id: string, opts: { apply?: boolean }) {
        const g = globals(this);
        await run(
          `issue.${action}-thread`,
          g,
          async () => {
            const target = await getIssueTarget(ref, { debug: g.debug });
            return setThreadResolution(target, id, action === "resolve", {
              ...opts,
              debug: g.debug,
            });
          },
          (data) => {
            const target = `thread ${id} on ${data.issue.identifier}`;
            if (data.unchanged) return `No change to ${target}.`;
            return data.applied
              ? `${data.resolve ? "Resolved" : "Reopened"} ${target}.`
              : `Dry run: would ${action} ${target}. Re-run with --apply to execute.`;
          },
        );
      });
  }

  issue
    .command("history")
    .description("List issue change history")
    .argument("<issue>")
    .option("--after <cursor>", "resume after a history entry")
    .option("--limit <n>", "max entries (default 50)", Number)
    .action(async function (this: Command, ref: string, opts: PageOptions) {
      const g = globals(this);
      await run(
        "issue.history",
        g,
        () => listHistory(ref, { ...opts, debug: g.debug }),
        formatHistory,
      );
    });
}
