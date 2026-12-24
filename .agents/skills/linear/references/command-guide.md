# Linear CLI Command Guide

## Entrypoints

Agents: define the checkout invoker once (see `SKILL.md`), then use bare names below.

```bash
export LINEAR_CLI_ROOT="${LINEAR_CLI_ROOT:-$HOME/Developer/clis/linear-cli}"
linear() { (cd "$LINEAR_CLI_ROOT" && bun run linear -- "$@"); }
linear-admin() { (cd "$LINEAR_CLI_ROOT" && bun run linear-admin -- "$@"); }
```

- Prefer that invoker over unverified PATH binaries (PATH may resolve to a different clone).
- Do not use Linear MCP for ticket/admin work when this CLI is available.
- Add `--json` to any command whose output will be parsed by an agent.
- Add `--debug` only when diagnosing API behavior; diagnostics are redacted but still belong in stderr, not copied into public comments.
- Optional global flag: `--profile <name>` (or `LINEAR_PROFILE`) for named credential profiles.
- The `--` after `bun run linear` / `bun run linear-admin` is required so Bun forwards flags to the CLI.

Examples below use `linear …` / `linear-admin …` assuming the invoker (or a verified PATH binary for this tree) is already in place.

## Authentication

Prefer interactive OAuth for local use:

```bash
linear auth login
linear auth whoami --json
linear auth status --json
```

Env credentials (exactly one request credential):

```bash
LINEAR_API_KEY=lin_api_...
LINEAR_ACCESS_TOKEN=...
```

`LINEAR_API_KEY` is sent directly as the `Authorization` header. `LINEAR_ACCESS_TOKEN` is sent as `Bearer <token>`. The CLI rejects runs where both are set.

Named profiles:

```bash
linear --profile mirelo auth login
op read 'op://…/API Key' | linear --profile client-a auth profile add-key
linear auth profile list
linear --profile client-a auth profile rename client-acme
linear --profile client-a auth profile remove
```

Profiles live under `~/.config/linear-cli/profiles/`. A selected profile takes precedence over `LINEAR_API_KEY`, `LINEAR_ACCESS_TOKEN`, and `LINEAR_CREDENTIALS_FILE`, which are ignored while it is selected.

The CLI can refresh credentials before sending a request. Queries may retry after HTTP 401 with refreshed credentials or after rate limits and transient server errors. The CLI never automatically retries a GraphQL document containing a mutation, including mixed documents sent through `linear-admin gql`. If a write fails, check the target in Linear before trying again.

Check identity and workspace:

```bash
linear auth whoami --json
linear-admin auth whoami --json
```

## Issue Reading

Get an issue by current identifier, UUID, Linear issue URL or Git branch:

```bash
linear issue get STU-123 --json
linear issue get https://linear.app/acme/issue/STU-123/fix-export --json
linear issue get --branch dev/stu-123-fix-export --json
```

Use one reference at a time. A URL must match the authenticated workspace’s URL key and contain the current identifier. After a team move, use the new URL, UUID or linked Git branch. Select the corresponding `--profile` explicitly. The CLI ignores the title slug, query and fragment. Branch lookup sends the supplied name to Linear. Both lookups exclude archived issues. Check `data.identifier`, `data.previousIdentifiers` and `data.branchName` after a team move. Use the current identifier for writes.

List attachments or find linked GitHub PRs using the same read-only references:

```bash
linear issue attachments STU-123 --limit 25 --json
linear issue attachments --branch dev/stu-123-fix-export --github-prs --json
linear issue by-pr https://github.com/org/repo/pull/123 --limit 25 --json
```

The command follows attachment pages and returns up to `--limit` matches (default 50). Raise the limit when `data.hasMore` is true. Each item in `data.attachments` has `id`, `sourceType`, `createdAt` and `githubPullRequestUrl`. The last field is null unless the link matches `https://github.com/<owner>/<repo>/pull/<number>`. Query strings, fragments, other URLs, titles and integration metadata are omitted. Verify merge and deployment separately with the repository and deployment provider.

`issue by-pr` looks up the canonical HTTPS GitHub PR URL in Linear without contacting GitHub. It removes the trailing slash, query and fragment. Each item in `data` pairs an `attachmentId` with its `issue`. Multiple issues can match and the same issue can appear more than once. The limit counts attachments (default 50, maximum 500). When `pageInfo.hasNextPage` is true, pass `pageInfo.endCursor` to `--after` with the same URL and profile. An empty array means no visible, unarchived attachments matched that URL on this page. Other URL variants or inaccessible links may exist.

Search issues (structured filters and/or full-text):

```bash
linear issue search --team STU --limit 25 --json
linear issue search --team STU --state "In Progress" --json
linear issue search --team STU --assignee me --json
linear issue search --query "export flow" --team STU --json
linear issue search --team STU --cycle active --priority urgent --label bug --label UI --json
linear issue search --state-type unstarted --state-type started --unblocked --json
linear issue search --query "export" --blocking --include-dependencies --json
linear issue search --parent STU-993 --due-from 2026-03-01 --due-before 2026-04-01 --json
linear issue search --creator me --created-since 2026-02-01 --created-before 2026-03-01 --json
linear issue search --query export --completed-since 2026-02-01 --completed-before 2026-03-01 --json
linear issue search --priority none --updated-since 2026-02-01 --updated-before 2026-03-01 --json
linear issue search --team STU --assignee unassigned --include-archived --json
```

All filters work with or without `--query`. Combine them to narrow the results.

- `--state` resolves a state within `--team`. Alternatively, repeat `--state-type` to match any of `triage`, `backlog`, `unstarted`, `started`, `completed`, `canceled`, or `duplicate` across teams.
- `--priority` accepts `none` (0), `urgent` (1), `high` (2), `medium` or `normal` (3), and `low` (4). Repeat `--label` to require every specified label. Use an ID for ambiguous names. Team searches include workspace labels.
- `--cycle` accepts a name, number, ID, `active`, or `next` with `--team`. Use `--cycle none` for unscheduled issues. `--parent` accepts an identifier, ID, or `none` for top-level issues.
- `--creator` accepts an email, name, ID or `me`. Search and issue detail include the creator, read-only delegate and lifecycle timestamps in JSON.
- Choose one of `--has-delegate`, `--no-delegate` or `--delegate-id <uuid>`. Combine it with `--assignee` to check ownership separately.
- Repeat `--sla-status` to match any of `low-risk`, `medium-risk`, `high-risk`, `breached`, `completed` or `failed`. Linear filters by status. Search and issue detail return the SLA deadline (`slaBreachesAt`), start and risk timestamps in JSON.
- Use `--snoozed` for issue snoozes ending after the search starts or `--not-snoozed` for absent or expired snoozes. Both ignore inbox notification snoozes. One command uses the same cutoff for every page it fetches. Running it again with `--after` sets a new cutoff. Add `--state-type triage` to restrict the workflow state.
- `--due-from`, `--created-since`, `--updated-since` and `--completed-since` include their lower bound. The matching `-before` flags exclude the upper bound. Use YYYY-MM-DD for due dates. Other ranges accept dates at midnight UTC or ISO timestamps with a timezone. Reopening clears `completedAt`, so completion ranges cannot reconstruct past transitions.
- `--blocked` requires an incoming blocker. `--unblocked` excludes incoming blockers. Either can combine with `--blocking` to require an outgoing block. Only visible, unarchived linked issues outside the completed, canceled and duplicate states count. An unblocked issue can itself be closed or in triage. Check its workflow state separately.
- `--include-dependencies` follows relation pages and returns both `dependencies.blockedBy` (incoming) and `dependencies.blocks` (outgoing). Dependency filters may scan additional candidates to satisfy `--limit` (default 50). Scope broad searches by team or project.

Read the issue array from `data`. While top-level `pageInfo.hasNextPage` is true, repeat the same search with `--after` set to `pageInfo.endCursor`. If the limit falls within a page, the cursor resumes after the last match. Invalid dependency pagination stops the search so an incomplete blocker list cannot qualify an issue as `--unblocked`. More candidates may remain even if none pass the dependency filters. Check each issue's `children.pageInfo.hasNextPage` and `labels.pageInfo.hasNextPage` before treating those lists as complete. Each contains at most 50 entries. To retrieve additional children, start a fresh search with `--parent` and the issue identifier. Only use that search’s top-level cursor with `--after`.

List comments and relations:

```bash
linear issue comments STU-123 --json
linear issue relation list STU-123 --json
```

### Link changes and follow discussions

```bash
linear issue link STU-123 https://github.com/example/app/pull/42 --json
linear issue link STU-123 https://example.org/spec --json
linear issue threads STU-123 --limit 20 --reply-limit 10 --json
linear issue threads STU-123 --after ROOT_CURSOR --json
linear issue replies COMMENT_ID --after REPLY_CURSOR --limit 25 --json
linear issue comment STU-123 --reply-to COMMENT_ID --body-file ./reply.md --json
linear issue edit-comment STU-123 COMMENT_ID --body-file ./progress.md --json
linear issue resolve-thread STU-123 COMMENT_ID --json
linear issue reopen-thread STU-123 COMMENT_ID --json
linear issue history STU-123 --limit 100 --json
linear issue history STU-123 --after HISTORY_CURSOR --json
```

Use the current issue identifier or UUID. Preview each write, then repeat with `--apply` after approval. Use the same profile for both steps.

To edit your own active, unsynced issue comment or reply, supply non-empty Markdown with `--body` or `--body-file` (`-` reads stdin). Inspect `data.diff`, then repeat with `--review <data.review> --apply`. The review hash binds the account, workspace, issue, comment, timestamp and both bodies. Preview again if anything changes. The CLI keeps the same credential throughout apply and never retries the mutation. It checks the edit timestamp and shows a diff if the saved text differs from your draft. Another edit can still race the write, so inspect the comment before retrying an unconfirmed edit.

`issue link` strips query strings and fragments from GitHub PR links and uses the GitHub integration with link kind `links`. Other HTTPS URLs go to Linear in full on apply. Review the original URL before linking it. The CLI rejects embedded credentials and displays only the origin for generic links. Avoid private or signed URLs. A matching active attachment returns `duplicate: true` without writing. Concurrent clients can still race between the check and the write.

`issue comments` keeps its flat output. Use `data.threads[].id` from `issue threads` for replies, resolution and reopening. The CLI checks that the root belongs to the issue and skips redundant resolution changes. A null `resolvedAt` means open.

History, threads and replies follow pages up to `--limit`. Threads also include up to `--reply-limit` replies per root. Both limits default to 50 and accept 1–500.

- When `data.hasMore` is true for history or threads, pass `data.pageInfo.endCursor` to the same command with `--after`. For threads this advances only the roots.
- When a thread has `hasMoreReplies`, use its root `id` and `repliesPageInfo.endCursor` with `issue replies`. Omit `--after` to start at the first reply. This command returns a `data` array with top-level `pageInfo`. Continue with its `endCursor` while `hasNextPage` is true. Keep each cursor with its original list and root.

History summarizes state, assignee, project, milestone, cycle, team, estimate, title, parent, priority, due date, labels, description updates and archival or trash changes. It omits raw change payloads and description text.

## Discovery

List workflow states:

```bash
linear states list --team STU --json
```

List labels:

```bash
linear labels list --team STU --include-workspace --json
```

List projects and cycles:

```bash
linear project list --team STU --json
linear project get Transcriptor --json
linear cycle list --team STU --only active --json
linear cycle get next --team STU --json
linear cycle report active --team STU --json
linear cycle unfinished 8 --team STU --limit 25 --json
```

Resolve cycles within a team by active, next, exact name, number or ID. Report current weighted progress separately from daily point and issue histories. Leave missing samples unknown. For closed cycles, `unfinished` returns membership at close with current issue fields. Continue on the same cycle with `--after <pageInfo.endCursor>` while `pageInfo.hasNextPage` is true.

List teams and users:

```bash
linear-admin teams list --json
linear-admin teams list --public --json
linear-admin users list --admin --json
linear-admin users list --inactive --json
```

Do not combine mutually exclusive filters such as `--private` with `--public`, or `--active` with `--inactive`.

## Saved custom views

Use `linear view list --json` to discover accessible views and `linear view get "Exact name" --json` to inspect one. Use the UUID for duplicate names or project/initiative-scoped views omitted from discovery.

Run `linear view issues VIEW_UUID --json` for Issue views or `linear view projects VIEW_UUID --json` for Project views. Initiative and FeedItem views support inspection only. Keep the same profile and view when continuing with `--after CURSOR` from `pageInfo.endCursor` while `pageInfo.hasNextPage` is true. Set `--limit N` to change the default of 50 rows.

Linear applies the saved filters and API ordering, which may differ from app sorting. Team views include subteam projects and exclude subteam issues by default.

## Initiatives

```bash
linear initiative list --limit 25 --json
linear initiative get "Platform reliability" --json
linear initiative projects INITIATIVE_UUID --json
linear initiative projects INITIATIVE_UUID --include-sub-initiatives --json
```

Use a UUID or an exact, unique name. Read `targetDate` with `targetDateResolution` to preserve date precision. Projects default to direct membership. Add `--include-sub-initiatives` to include projects from sub-initiatives. The JSON field `includeSubInitiatives` shows the selected scope.

List and projects return up to 50 rows by default. Change this with `--limit N`. When `pageInfo.hasNextPage` is true, repeat the command with `--after` set to `pageInfo.endCursor`, keeping the profile, initiative and scope unchanged.

## Project planning

```bash
linear project statuses --json
linear project create --team STU --name "Export" --description-file ./summary.md --status Planned --priority urgent --json
linear project update PROJECT_ID --team STU --priority none --json
linear project update PROJECT_ID --lead me --content-file ./overview.md --json
linear issue update STU-123 --project PROJECT_ID --json
```

- Creation requires `--team` (key, name, or ID) and `--name`. It rejects same-team names that match after trimming and ignoring case, including archived projects.
- Creation and updates accept `--description` or `--description-file` (up to 255 Unicode characters), `--status` (name, type, or ID) and `--priority`. Omit optional fields to keep Linear's defaults on creation or existing values on update.
- Use `none` (0), `urgent` (1), `high` (2), `medium` or `normal` (3), or `low` (4). Both `project get` and `project list` return numeric `priority` and text `priorityLabel`.
- Review `data.input` before adding `--apply` to an approved write. Use `data.result.id` from creation to link existing issues individually. Unchanged priority produces no write.

Use `project statuses [--include-archived]` for status IDs and types. Project lists and details include `lead` and `progress` (a fraction). Details also include `teams` (first 250 with page info), `content` and `updatedAt`. Use `--lead me`, a name, email or ID on create or update, or `--lead none` to clear on update.

The full Markdown overview uses `--content` or `--content-file PATH|-` on create or update. Empty text is rejected. This field is separate from the short description and status updates. Review the entire replacement in `data.contentChange.diff` and the other changes in `data.input`. After approval, repeat the update with `--expect-updated-at <data.readUpdatedAt> --apply`. A conflict requires another read and preview. The CLI checks the timestamp and content again before writing, but the operation is not atomic.

### Filter projects

```bash
linear project list --team STU --name export --lead me --status Planned --priority high --limit 20 --json
linear project list --health outdated --target-from 2027-01-01 --target-to 2027-03-31 --json
linear project list --violated-dependencies --json
```

Combine a case-insensitive partial name, lead (name, email, ID or `me`), status and priority. A status name or type must match exactly one status. If several share a type, use an ID from `project statuses`. Use `--health` with `onTrack`, `atRisk`, `offTrack`, `outdated` or `noUpdate`. Linear accounts for update age when filtering. The returned `health` is the last reported value and can be stale.

Use inclusive YYYY-MM-DD bounds with `--start-from`, `--start-to`, `--target-from` and `--target-to`. Read `startDateResolution` and `targetDateResolution` alongside the dates for broader periods such as months or quarters.

JSON keeps projects in `data`. Check the cursor even when the page is short. When `pageInfo.hasNextPage` is true, repeat the same filters and limit with `--after <pageInfo.endCursor>`.

### Project milestones

```bash
linear project milestone list --project PROJECT_ID --team STU --limit 25 --json
linear project milestone create --project PROJECT_ID --name Beta --target-date 2027-01-15 --json
linear project milestone update Beta --project PROJECT_ID --description-file ./scope.md --target-date none --json
linear issue create --team STU --project PROJECT_ID --milestone Beta --title "Test export" --json
linear issue update STU-123 --milestone Beta --json
linear issue search --project PROJECT_ID --milestone Beta --json
linear issue update STU-123 --milestone none --json
```

- Resolve the project by name or ID. Add `--team` to disambiguate. Listing defaults to 50 and supports `--include-archived`.
- Create and update accept `--name`, `--description` or `--description-file PATH|-`, and `--target-date YYYY-MM-DD`. Use `none` to clear the date on update. Names are checked across the project, including archived milestones, ignoring case and surrounding whitespace. After an uncertain write, list milestones before retrying.
- Use a milestone name or ID in the specified project. Issue updates default to the current project. A change of project clears the old milestone unless you supply a replacement. `--milestone none` clears an assignment on update or finds issues without a milestone on search. Use the milestone ID for a milestone named `None`.

### Project dependencies

`linear project dependencies "Export" --team STU --limit 25 --json` reads relations by project name or ID. Omit `--team` for a unique reference. Use `--include-archived` to include archived projects and relations.

`data.incoming` and `data.outgoing` each return up to 50 nodes by default (maximum 500 per direction). When `pageInfo.hasNextPage` is true, pass that side’s `pageInfo.endCursor` to `--incoming-after` or `--outgoing-after`. A side without a cursor starts over. Invalid pagination on either side fails the whole command. Direction follows source and target. The CLI preserves both milestones, raw anchors and relation type without inferring blockers.

## Issue Mutations

Issue mutations are dry-run by default. A dry-run resolves references and returns the planned GraphQL input without changing Linear.

Update an issue:

```bash
linear issue update STU-123 --state Done --json
linear issue update STU-123 --assignee me --priority high --json
linear issue update STU-123 --project Transcriptor --cycle active --due-date 2026-03-01 --estimate 3 --json
linear issue update STU-123 --add-label bug --remove-label wontfix --json
linear issue update STU-123 --label bug --label customer-impact --json
```

`--label` replaces the full label set. Review all current names in `data.plannedChanges.labels.from` when a change is planned. The CLI reads every page and stops before preview or apply if it cannot verify the full set. Prefer `--add-label` / `--remove-label` for incremental changes. Do not combine replace and add/remove in one command.

Create an issue:

```bash
linear issue create --team STU --title "Fix import regression" --description-file ./issue.md --json
linear issue create --team STU --project Transcriptor --cycle active --title "Ship export" --json
```

Create 1–50 issues as a single transaction on one team:

```bash
linear issue batch-create --file ./tickets.json --json > ./plan.json
linear issue batch-create --file ./tickets.json --plan ./plan.json --json
```

- Supply a JSON object with `team`, optional `project` and `cycle`, and an `issues` array. Use unique local keys, for example `{"team":"STU","issues":[{"key":"a","title":"Export"},{"key":"b","title":"Verify","parentKey":"a"}]}`.
- Review the full dry-run envelope, including profile, workspace, team and resolved input. Only after explicit approval add `--apply` to the second command. Store the files outside the checkout and preserve the original plan until the outcome is known.
- If an apply is interrupted, repeat the second command without `--apply` and check for existing UUIDs. A new preview creates fresh IDs. The batch includes parent links only. Add blocking relations separately.

Update 1–50 explicit, unique issue identifiers or UUIDs on one team with one shared patch:

```bash
linear issue batch-update STU-1 STU-2 --assignee me --cycle next --json > ./update.json
linear issue batch-update STU-1 STU-2 --assignee me --cycle next --plan ./update.json --json
```

- Combine `--assignee` (me, name, email or ID), `--cycle` (active, next, name, number or ID on this team), `--priority`, `--due-date YYYY-MM-DD` and `--estimate`. Review a separate plan per owner and refresh it if a match changes or the cycle rolls over. Use `none` to clear. Search results never expand automatically.
- Repeat `--add-label` and `--remove-label` for incremental edits, e.g. `--add-label release-ready --remove-label blocked`. Use team or workspace label IDs for ambiguous names. Review `data.labels` and each row’s full before and after `labelIds`. Never specify a group parent. Multi-select siblings are allowed. Remove a conflicting single-select sibling in a separate reviewed batch before adding its replacement.
- Save the full envelope privately outside the checkout. Review profile, workspace, viewer, team, each UUID, `updatedAt`, before/after values and the exact write IDs. Add `--apply` to the second command only after approval. Keep the target order and patch unchanged.
- Apply rechecks the full plan and skips unchanged rows. There is at most one write. Concurrent edits can race the final read. On a missing or uncertain response inspect every target before planning another write. Never retry blindly.

- Single and batch creates and updates accept integer estimates from 0 to 64 when estimation is enabled. Zero requires team support. The CLI sends the exact number. If Linear returns a different estimate, the write succeeded and the CLI exits with `EstimateAdjustmentError` listing requested and returned values. Do not retry. Inspect `error.details.adjustments` and `error.details.issues` in JSON for the differences and all written issues, including creation URLs and batch keys.

Comment on an issue:

```bash
linear issue comment STU-123 --body-file ./comment.md --json
```

Archive / relations:

```bash
linear issue archive STU-123 --json
linear issue unarchive STU-123 --json
linear issue relation create STU-123 --type blocks --related STU-124 --json
linear issue relation delete RELATION_ID --json
```

Relation types: `blocks`, `duplicate`, `related`, `similar`.

Apply only after explicit user approval:

```bash
linear issue update STU-123 --state Done --apply --json
linear issue create --team STU --title "Fix import regression" --description-file ./issue.md --apply --json
linear issue comment STU-123 --body-file ./comment.md --apply --json
linear issue archive STU-123 --apply --json
```

Supported priority values are `none`, `urgent`, `high`, `normal`, `low`, or numeric `0` through `4`.

Use `none`, `null`, or `unassigned` to clear an assignee. Use `none` to clear parent, project, cycle, due date, or estimate where those flags accept clear values.

## Admin Operations

List webhooks:

```bash
linear-admin webhooks list --json
```

Create a webhook dry-run:

```bash
linear-admin webhooks create --url https://example.com/webhooks/linear --team TEAM_ID --resource Issue --json
```

Update / rotate / delete webhook dry-runs:

```bash
linear-admin webhooks update WEBHOOK_ID --label production --enabled --json
linear-admin webhooks rotate-secret WEBHOOK_ID --json
linear-admin webhooks delete WEBHOOK_ID --json
```

Webhook creation requires HTTPS, rejects localhost URLs, requires at least one `--resource`, and requires exactly one scope: `--team` or `--all-public-teams`. Rotated secrets are sensitive; treat applied rotate-secret output carefully.

Apply admin mutations only after explicit user approval:

```bash
linear-admin webhooks create --url https://example.com/webhooks/linear --team TEAM_ID --resource Issue --apply --json
linear-admin webhooks update WEBHOOK_ID --disabled --apply --json
linear-admin webhooks rotate-secret WEBHOOK_ID --apply --json
linear-admin webhooks delete WEBHOOK_ID --apply --json
```

## Notifications (Inbox)

List and inspect inbox notifications:

```bash
linear notification list --limit 25 --json
linear notification list --unread --limit 25 --json
linear notification list --category reviews --type pullRequestCommented --since 2026-07-01T00:00:00.000Z --json
linear notification get NOTIFICATION_ID --json
linear notification unread-count --json
```

`--limit` defaults to `50`. `--unread` and `--category` filter client-side (Linear’s `NotificationFilter` does not expose `readAt` or `category`); listing pages until the requested `--limit` is filled or the inbox ends. A 100-page scan cap (~5,000 rows) throws if it is hit before the limit is filled — narrow with `--since` / `--before` / `--type` / `--subscription-type` rather than relying on silent truncation. `--type`, `--subscription-type`, `--since`, and `--before` use server filters (`--subscription-type` is validated locally; `--since` must be ≤ `--before`).

`notification list` and `get` request full details first. If Linear rejects the presentation fields during schema validation, the CLI retries the read with fewer fields. Triage writes always use that smaller selection to avoid replaying a mutation. In these results, `title`, `subtitle`, `url` and `inboxUrl` are `null` in JSON and display as `(unavailable)` where shown. Pull request notifications include `pullRequestId` with `pullRequest: null`. Use `notification get` for full details where supported.

`notification unread-count` reports Linear’s `notificationsUnreadCount`. If the schema rejects that field, the command fails as unsupported. Grouped activity and filtered inbox pages cannot provide an equivalent total.

Triage mutations are dry-run by default:

```bash
linear notification update NOTIFICATION_ID --read --json
linear notification update NOTIFICATION_ID --read-at 2026-07-22T12:00:00.000Z --json
linear notification mark-read --issue STU-123 --json
linear notification mark-unread --project Transcriptor --json
linear notification snooze --issue STU-123 --until 2026-07-23T12:00:00.000Z --json
linear notification unsnooze --issue STU-123 --json
linear notification archive NOTIFICATION_ID --json
linear notification archive-all --issue STU-123 --json
linear notification unarchive NOTIFICATION_ID --json
```

Entity selectors for batch ops: exactly one of `--id`, `--issue`, `--project`, `--initiative`, `--project-update`, `--initiative-update`, or `--oauth-client-approval`. Pull request inbox rows have no entity selector in Linear’s API — use `--id`.

Subscriptions and channel preferences:

```bash
linear notification subscription list --json
linear notification subscription get SUBSCRIPTION_ID --json
linear notification subscription create --team STU --type issue --json
linear notification subscription update SUBSCRIPTION_ID --inactive --json
linear notification subscription delete SUBSCRIPTION_ID --json
linear notification category-channel get --json
linear notification category-channel set --channel desktop --category mentions --subscribe --json
```

Apply only after explicit approval:

```bash
linear notification update NOTIFICATION_ID --read --apply --json
linear notification mark-read --issue STU-123 --apply --json
linear notification archive NOTIFICATION_ID --apply --json
linear notification subscription create --team STU --type issue --apply --json
linear notification subscription delete SUBSCRIPTION_ID --apply --json
linear notification category-channel set --channel email --category reviews --unsubscribe --apply --json
```

## Linear Docs

`<ref>` accepts `https://linear.app/<org>/document/<title-slug>-<slugId>`, the bare slugId, or a document UUID. A ref that does not resolve is a `ConfigError` (exit `2`), never an empty success; for a URL the message names the URL's workspace so a wrong `--profile` is obvious.

Read:

```bash
linear doc get REF --json                      # metadata (id, slugId, title, url, icon, color, project, team, creator, updatedBy, createdAt, updatedAt) + content
linear doc get REF --section "EST-006" --json   # metadata + section {heading, level, line, content}; no full content
linear doc list [--project P | --team T] [--include-archived] [--limit 20] --json
linear doc search TEXT [--project P | --team T] [--include-archived] [--limit 20] --json
linear doc comments REF [--limit 50] --json     # author, createdAt, body, resolvedAt/resolvingUser, parent (thread)
```

`--section` matching is case-insensitive; an exact heading text wins, else the text must appear as a whole token. Zero or multiple matches is an error listing candidates. Headings in fenced code are ignored.

`doc search` uses `searchDocuments`: `--project` and `--team` are client-side filters over at most 4 pages of 50 results (Linear's `teamId` argument only boosts ranking; `--team` also sends it). Excerpts are computed locally; content is not returned.

Write (dry-run by default; `--apply` executes):

```bash
linear doc create --title T [--project P | --team T] [--content MD | --content-file PATH|-] [--icon I] [--color HEX] --json
linear doc update REF [--title T] [--project P] [--icon I] [--color HEX] --json
linear doc update REF --content-file PATH|- --json                     # replace the whole body
linear doc update REF --section HEADING --content-file PATH --json     # replace one section (file must start with its heading)
linear doc update REF --append-file PATH|- --json                      # append to the end
linear doc archive REF --json                                          # documentDelete -> trash (restorable)
linear doc restore REF --json                                          # documentUnarchive
linear doc comment REF (--body MD | --body-file PATH|-) [--reply-to COMMENT_ID] --json
```

Dry-run JSON for `doc update` contains `input` (exact `documentUpdate` input), `plannedChanges`, `readUpdatedAt`, and for content edits `contentChange.diff` (unified diff). Apply a content edit with:

```bash
linear doc update REF --section HEADING --content-file PATH --expect-updated-at READ_UPDATED_AT --apply --json
```

Content edits refuse `--apply` without `--expect-updated-at`. A mismatch raises `ConflictError` (exit `1`, `error.details.expectedUpdatedAt/actualUpdatedAt`) and writes nothing. The CLI also re-reads right before the mutation and refuses if the doc changed. `--reply-to` must be a thread-root comment on the same document. There is no permanent delete.

## Raw GraphQL

Use raw GraphQL only when no structured command fits.

```bash
linear-admin gql ./query.graphql --vars ./vars.json --json
```

Rules:

- Store the document in a `.graphql` file.
- Store variables in a JSON file and pass `--vars`.
- The CLI parses the GraphQL document AST to detect mutation operations.
- Mutation documents are dry-run by default and execute only with `--apply`.
- Prefer query documents for inspection and structured CLI commands for common issue mutations.

## Output And Errors

JSON output uses envelopes with the operation name and either result data or error details. Successful dry-runs exit `0`; configuration and usage errors exit `2`; other failures exit `1`. A refused stale document write is `ConflictError` (exit `1`).

When a command collects pages into one array, a missing or repeated cursor or a page cap with more results pending raises `ConfigError` (exit `2`) if the requested limit is still unmet. Treat this as an incomplete lookup. For filtered `doc search`, narrow the search text or reduce `--limit` to fit the four-page scan.

GraphQL errors are treated as failures even if the HTTP status is `200`.

Applied mutations are auditable. Set `LINEAR_ADMIN_AUDIT_LOG=./audit.jsonl` to record redacted JSONL audit lines for applied mutations.

## Repository Verification

Before changing this CLI or skill, run focused checks when possible:

```bash
bun test
bun run typecheck
```

Run the full gate before committing:

```bash
bun run verify
```

The gate verifies the pinned SDK schema even with schema overrides set. Run `bun run schema:compare <full-linear/linear-commit-sha>` separately for advisory drift. Inspect the failed document count even on exit 0. Exit 2 means the check was incomplete.
