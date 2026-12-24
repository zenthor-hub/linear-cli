# linear-cli

[![CI](https://github.com/zenthor-hub/linear-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/zenthor-hub/linear-cli/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@zenthor-hub/linear-cli.svg)](https://www.npmjs.com/package/@zenthor-hub/linear-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Agent-friendly Linear CLIs for issue workflows and administrative operations.

> **Disclaimer:** This is an unofficial, community-maintained project by [zenthor-hub](https://github.com/zenthor-hub). It is not published, endorsed, or supported by Linear (Linear Orbit, Inc.). This project is not affiliated with or sponsored by Linear. "Linear" is a trademark of Linear Orbit, Inc.

## Install

Install globally with Bun:

```bash
bun install -g @zenthor-hub/linear-cli
```

This package requires Node.js 22.12 or newer.

Then authenticate and run commands directly:

```bash
linear auth login
linear auth whoami
linear issue get STU-123
```

This repo exposes two command surfaces:

- `linear` for day-to-day issue workflow: get/search/create/update/comment, Linear Docs, inbox notifications, plus state and label discovery.
- `linear-admin` for administrative operations: users, teams, webhooks, and raw GraphQL.

## Goals

- Provide a narrow admin CLI for Linear administrative actions.
- Provide an agent-safe issue CLI for normal ticket work.
- Use Linear's public GraphQL API directly.
- Default bulk and destructive operations to dry-run mode.
- Produce auditable output for every mutation.
- Keep secrets outside the repository.
- Avoid duplicating MCP functionality unless it is needed for admin command composition, or agents depend on it when the MCP is unavailable (see Linear Docs below).

## Non-goals

- Rebuild the full Linear app or MCP feature set. Linear Docs (`linear doc`) are a deliberate exception: they hold agent-workflow data (product rules, ledgers, specs), the Linear MCP is often not authorized in agent sessions, and linear.app document URLs open in the desktop app instead of a readable page, which left raw GraphQL as the only route. Docs therefore get first-class read, search, write, and comment commands.
- Maintain a hand-written wrapper for every Linear GraphQL type.
- Store Linear API tokens in config files committed to the repo.
- Hide GraphQL failures behind vague CLI errors.

## Linear API Basis

Linear's public API is GraphQL at:

```text
https://api.linear.app/graphql
```

Linear supports both personal API keys and OAuth2 access tokens. Personal API keys are appropriate for local personal scripts. OAuth2 is the better choice for applications or shared tooling, and the `admin` scope is required for admin-level endpoints. Linear also supports client credentials tokens for server-to-server OAuth applications when enabled for the OAuth app.

Relevant docs:

- GraphQL API: https://linear.app/developers/graphql
- OAuth2: https://linear.app/developers/oauth-2-0-authentication
- Webhooks: https://linear.app/developers/webhooks

## Command Surface

### Find an issue and its linked changes

Both `issue get` and `issue attachments` accept an identifier, UUID, HTTPS Linear issue URL or `--branch <name>`. Use one at a time. URL lookup checks the workspace against the selected account and requires the current issue identifier. After a team move, use the new URL, UUID or linked Git branch. Branch lookup uses Linear’s Git integration. URL and branch lookups exclude archived issues. `issue get` shows the current identifier, branch and any `previousIdentifiers` from team moves.

`issue attachments` lists attachment IDs, source types, creation times and canonical GitHub PR links. It omits other URLs, query strings, fragments, titles and integration metadata. Use `--github-prs` to filter before applying `--limit` (default 50). If `data.hasMore` is true, raise the limit to see more matches. A link alone cannot establish whether a PR merged or a change deployed.

`issue by-pr` looks up the canonical HTTPS GitHub PR URL in Linear without contacting GitHub. It removes the trailing slash, query and fragment. Each item in `data` pairs an `attachmentId` with its `issue`. Multiple issues can match and the same issue can appear more than once. The limit counts attachments (default 50, maximum 500). When `pageInfo.hasNextPage` is true, pass `pageInfo.endCursor` to `--after` with the same URL and profile. An empty array means no visible, unarchived attachments matched that URL on this page. Other URL variants or inaccessible links may exist.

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

### Command examples

Daily issue workflow:

```bash
linear auth login
linear auth whoami
linear issue get STU-123
linear issue get https://linear.app/acme/issue/STU-123/fix-export
linear issue get --branch dev/stu-123-fix-export --json
linear issue attachments STU-123 --limit 25 --json
linear issue attachments --branch dev/stu-123-fix-export --github-prs --json
linear issue by-pr https://github.com/org/repo/pull/123 --limit 25 --json
linear issue search --team STU --state "In Progress" --limit 25
linear issue search --query "export flow" --team STU
linear issue search --team STU --priority urgent --label bug --cycle active --json
linear issue search --state-type unstarted --unblocked --include-dependencies --json
linear issue search --parent STU-993 --due-before 2026-03-01 --updated-since 2026-02-01 --json
linear issue search --project Transcriptor --limit 25
linear issue update STU-123 --state Done --assignee me
linear issue update STU-123 --project Transcriptor --cycle active --due-date 2026-03-01
linear issue update STU-123 --add-label bug --remove-label wontfix
linear issue update STU-123 --parent STU-993
linear issue update STU-123 --parent none
linear issue comment STU-123 --body-file ./comment.md
linear issue comments STU-123
linear issue create --team STU --title "Fix import" --description-file ./body.md
linear issue create --team STU --project Transcriptor --cycle active --title "Fix export flow"
linear issue create --team STU --parent STU-993 --title "Fix child flow"
linear issue archive STU-123
linear issue relation list STU-123
linear issue relation create STU-123 --type blocks --related STU-124
linear project statuses --json
linear project list --team STU
linear project list --lead me --health outdated --limit 20 --json
linear project list --violated-dependencies --target-to 2027-03-31 --json
linear project get Transcriptor
linear project create --team STU --name "Export" --description "Ship export" --status Planned --priority urgent --json
linear project update Transcriptor --team STU --priority high --json
linear project update Transcriptor --description "Updated summary"
linear project update Transcriptor --lead me --content-file ./overview.md --json
linear project milestone list --project Transcriptor --json
linear project milestone create --project Transcriptor --name Beta --target-date 2027-01-15 --json
linear project milestone update Beta --project Transcriptor --description-file ./beta.md --json
linear issue create --team STU --title "Test export" --project Transcriptor --milestone Beta --json
linear issue search --project Transcriptor --milestone Beta --json
linear issue update STU-123 --milestone none --json
linear project update Transcriptor --status Paused --start-date 2026-02-01 --target-date 2026-04-01 --apply
linear project post-update Transcriptor --body-file ./status.md --health onTrack
linear project updates Transcriptor --limit 10
linear cycle list --team STU --only active
linear states list --team STU
linear labels list --team STU
linear labels create --name "Source: Meeting 2026-08-04" --color "#0ea5e9"
linear labels create --name "Source: Meeting 2026-08-04" --color "#0ea5e9" --apply
linear notification list --unread --limit 25
linear notification list --category reviews --type pullRequestCommented --since 2026-07-01T00:00:00.000Z
linear notification unread-count
linear notification get NOTIFICATION_ID
linear notification update NOTIFICATION_ID --read
linear notification mark-read --issue STU-123
linear notification archive NOTIFICATION_ID
linear notification subscription list
linear notification subscription create --team STU --type issue
linear notification subscription delete SUBSCRIPTION_ID
linear notification category-channel get
linear notification category-channel set --channel desktop --category mentions --subscribe
```

Linear Docs (`<ref>` is a linear.app document URL, the trailing slugId, or a UUID):

```bash
linear doc get https://linear.app/acme/document/rules-ledger-1d4ba304cb49
linear doc get 1d4ba304cb49 --section "EST-006" --json   # one markdown section only
linear doc list --project Transcriptor --limit 20          # metadata + url, no content
linear doc list --team STU
linear doc search "rules ledger" --limit 10                # metadata + short excerpt
linear doc create --title "Spec" --project Transcriptor --content-file ./spec.md
linear doc create --title "Spec" --team STU --content-file - < ./spec.md
linear doc update 1d4ba304cb49 --title "New title" --icon Database --color "#0ea5e9"
linear doc update 1d4ba304cb49 --section "EST-006" --content-file ./est-006.md   # dry run prints a diff
linear doc update 1d4ba304cb49 --section "EST-006" --content-file ./est-006.md \
  --expect-updated-at 2026-10-19T11:04:47.787Z --apply
linear doc update 1d4ba304cb49 --append-file ./new-rule.md
linear doc update 1d4ba304cb49 --content-file ./whole-body.md
linear doc archive 1d4ba304cb49            # documentDelete: moves to trash, restorable
linear doc restore 1d4ba304cb49            # documentUnarchive
linear doc comments 1d4ba304cb49
linear doc comment 1d4ba304cb49 --body-file ./comment.md
linear doc comment 1d4ba304cb49 --body "Agreed." --reply-to COMMENT_ID
```

Administrative workflow:

```bash
linear-admin auth whoami
linear-admin gql ./queries/viewer.graphql --vars ./vars/viewer.json
cat ./mutation.graphql | linear-admin gql -
linear-admin gql - --schema ./schema.graphql --vars ./vars.json
linear-admin webhooks list
linear-admin webhooks create --url https://example.com/webhooks/linear --team TEAM_ID --resource Issue
linear-admin webhooks update WEBHOOK_ID --label production --enabled
linear-admin webhooks rotate-secret WEBHOOK_ID
linear-admin webhooks delete WEBHOOK_ID
linear-admin teams list
linear-admin users list --include-archived
```

Use `linear` for tickets. Use `linear-admin` for workspace/admin tasks. Keep raw GraphQL available under `linear-admin` as an escape hatch so one-off admin work does not force a permanent command.

### Issue search

```bash
linear issue search --creator me --created-since 2026-03-01 --created-before 2026-04-01 --json
linear issue search --state-type triage --not-snoozed --no-delegate --json
linear issue search --query export --has-delegate --sla-status high-risk --sla-status breached --json
linear issue search --query export --completed-since 2026-03-01 --completed-before 2026-04-01
```

Filter by creator (email, name, ID or `me`) and by creation, update or completion time. Each `--*-since` includes the start and each `--*-before` excludes the end. Dates mean midnight UTC. ISO timestamps require a timezone. Reopening an issue clears `completedAt`, so completion searches only report current completions.

Choose one of `--has-delegate`, `--no-delegate` or `--delegate-id <uuid>`. Combine it with `--assignee` to check ownership separately.

Repeat `--sla-status` to match any of `low-risk`, `medium-risk`, `high-risk`, `breached`, `completed` or `failed`. Linear filters by status. Search and issue detail return the SLA deadline (`slaBreachesAt`), start and risk timestamps in JSON.

Use `--snoozed` for issue snoozes ending after the search starts or `--not-snoozed` for absent or expired snoozes. Both ignore inbox notification snoozes. One command uses the same cutoff for every page it fetches. Running it again with `--after` sets a new cutoff. Add `--state-type triage` to restrict the workflow state.

Search tables show lifecycle dates and full SLA deadline and snooze timestamps when present. Use `issue get` or `--json` for full timestamps. Both commands include the creator and read-only delegate.

Combine filters with or without `--query`. Use `--blocked` for issues with open blockers and `--blocking` for issues blocking open work. `--unblocked` only checks for the absence of open blockers. Pair it with `--state-type` to select a workflow stage across teams. `--include-dependencies` lists open issues in each direction as `dependencies.blockedBy` and `dependencies.blocks`.

JSON keeps the issue array in `data`. If `pageInfo.hasNextPage` is true, repeat the search with `--after <pageInfo.endCursor>` to check more candidates. Check `children.pageInfo` and `labels.pageInfo` on each issue to see whether either list extends past 50 entries. For more children, start a fresh `issue search --parent STU-123 --json` and paginate with that search’s cursor.

### Saved custom views

```bash
linear view list --limit 25 --json
linear view get "Release blockers" --json
linear view issues "Release blockers" --limit 50 --json
linear view projects "Active launches" --after CURSOR --json
```

Use a UUID or an exact, unique name. Linear's view list and name lookup include accessible personal and shared views and exclude views scoped to a project or initiative. Use a known UUID for direct lookup. Check `modelName` with `view get` before reading results. Only Issue and Project views support execution.

Linear evaluates the saved filters with the current profile's permissions. Team views exclude subteam issues and include subteam projects by default. Results use API pagination order (createdAt), which can differ from the app's sorting and grouping. List and result commands default to 50 rows. When `pageInfo.hasNextPage` is true, repeat the command with `--after` set to `pageInfo.endCursor`.

### Initiatives

```bash
linear initiative list --limit 25 --json
linear initiative get "Platform reliability" --json
linear initiative projects INITIATIVE_UUID --json
linear initiative projects INITIATIVE_UUID --include-sub-initiatives --json
```

Use a UUID or an exact, unique name. Read `targetDate` with `targetDateResolution` to preserve date precision. Projects default to direct membership. Add `--include-sub-initiatives` to include projects from sub-initiatives. The JSON field `includeSubInitiatives` shows the selected scope.

List and projects return up to 50 rows by default. Change this with `--limit N`. When `pageInfo.hasNextPage` is true, repeat the command with `--after` set to `pageInfo.endCursor`, keeping the profile, initiative and scope unchanged.

### Coverage note

Use `linear --help` to find supported commands, including `linear initiative`, `linear notification` and `linear doc`. For operations without a dedicated command, `linear-admin gql` accepts GraphQL documents. Mutations default to dry-run and require `--apply`.

### Notifications

`notification list` and `get` request full details first. If Linear rejects the presentation fields during schema validation, the CLI retries the read with fewer fields. Triage writes always use that smaller selection to avoid replaying a mutation. In these results, `title`, `subtitle`, `url` and `inboxUrl` are `null` in JSON and display as `(unavailable)` where shown. Pull request notifications include `pullRequestId` with `pullRequest: null`. Use `notification get` for full details where supported.

`notification unread-count` reports Linear’s `notificationsUnreadCount`. If the schema rejects that field, the command fails as unsupported. Grouped activity and filtered inbox pages cannot provide an equivalent total.

### Project dependencies

`linear project dependencies "Export" --team STU --limit 25 --json` reads relations by project name or ID. Omit `--team` for a unique reference. Use `--include-archived` to include archived projects and relations.

`data.incoming` and `data.outgoing` each return up to 50 nodes by default (maximum 500 per direction). When `pageInfo.hasNextPage` is true, pass that side’s `pageInfo.endCursor` to `--incoming-after` or `--outgoing-after`. A side without a cursor starts over. Direction follows source and target. The CLI preserves both milestones, raw anchors and relation type without inferring blockers.

### Cycle reporting

Use a team key, name or ID with a non-archived cycle reference (active, next, exact name, number or ID).

```bash
linear cycle get next --team STU --json
linear cycle report active --team STU --json
linear cycle unfinished 8 --team STU --limit 25 --json
linear cycle unfinished 8 --team STU --limit 25 --after CURSOR --json
```

`get` and `report` return Linear’s current weighted `progress` (0–1). The report also shows daily estimates in points (scope, completed and in progress) and separate total and completed issue counts. JSON preserves each history array. The table aligns them by zero-based index and marks missing samples with `-`. Zero is a recorded value. These histories do not measure capacity.

`unfinished` requires a non-null `completedAt`. Membership comes from Linear at cycle close, including visible archived issues. Issue details are current, so an issue can now be done or assigned to another cycle. JSON returns issues in `data` with the original `cycle` and `pageInfo` alongside. The default limit is 50. When `pageInfo.hasNextPage` is true, reuse `pageInfo.endCursor` with the same team and cycle.

### Linear Docs behaviour

- Writes (`create`, `update`, `archive`, `restore`, `comment`) are dry runs unless `--apply` is passed. Dry runs print the exact `documentCreate` / `documentUpdate` / `commentCreate` input; content updates also print a unified diff of the current body against the new one.
- `--section <heading>` matches heading text case-insensitively: an exact heading wins, otherwise the text must appear as a whole token (`EST-006` matches `## EST-006 — …`, not `EST-0061`). Zero or several matches is an error that lists the candidates. A section runs from its heading to the next heading of the same or higher level; headings inside fenced code are ignored. A section replacement must itself start with a heading line.
- Stale-write guard: content edits with `--apply` require `--expect-updated-at` (the `updatedAt` printed by the dry run or `doc get`). The command refuses with `ConflictError` if the document changed since then, and re-reads the document immediately before writing and refuses again if it changed. Linear has no conditional write, so a concurrent edit landing in the milliseconds between that final read and the mutation cannot be excluded.
- `doc archive` uses `documentDelete`, which moves the document to Linear's trash (archived, restorable with `doc restore` / `documentUnarchive`). The public API offers no permanent document delete, so this CLI has none.
- `doc search` uses Linear's `searchDocuments`; it has no container filter (its `teamId` argument only boosts ranking), so `--project` and `--team` are filtered client-side across at most 4 result pages of 50. Excerpts are computed locally from the content, which is not returned. `doc list` and `doc search` default to 20 results.
- `--team` on `doc create`/`list`/`search` uses the team container that Linear's schema marks `[Internal]`. Team-level docs have no project.
- Document content is passed through verbatim. The opt-in audit log keeps its existing credential redaction.

## Safety Defaults

- `--dry-run` is the default for bulk or destructive commands.
- `--apply` is required to perform mutations with broad impact.
- Print affected entity IDs before applying a mutation.
- `project create` requires one team and a name. The CLI checks for matching names on that team, including archived projects, ignoring case and surrounding whitespace. After an uncertain write, check `project get` before retrying.
- `project create` and `project update` accept `--priority` as `none` (0), `urgent` (1), `high` (2), `medium` or `normal` (3), or `low` (4). Both `project get` and `project list` return `priority` and `priorityLabel` in JSON.
- `project statuses` lists status names, types and IDs. For `project list --status`, use an ID when a name or type matches multiple statuses. `project list` and `project get` show the lead and progress. `project get` also returns teams, the full Markdown overview (`content`) and `updatedAt`. Set `--lead` by email, name, ID or `me` on create or update. Use `--lead none` to clear it on update.
- Use `--content` or `--content-file` on project create or update for a nonempty overview. An update replaces the full overview. Review `data.contentChange.diff`, then repeat the command with `--apply --expect-updated-at <data.readUpdatedAt>`. If the project changes, read it again and redo the preview. The final read and write are separate requests.
- Milestones belong to one project. Creation and renaming check for matching names, including archived milestones. For issue creation and search, pair a milestone name or ID with `--project`. Updates can use the issue’s current project. Moving or clearing the project clears the old milestone unless you assign a new one. Use `--milestone none` to clear an assignment or search for unassigned issues. Use the milestone ID for a milestone named `None`.
- `issue update --label` replaces all labels. Review `data.plannedChanges.labels.from` in the JSON preview for the full list, including labels beyond the first 50. Use `--add-label` or `--remove-label` for incremental edits.
- To link an existing issue, use `linear issue update STU-123 --project PROJECT_ID --json`. Review the dry run for each write before adding `--apply`.
- Project updates resolve the project and fetch current state before planning; unchanged project fields are reported as a no-op.
- Project lists, project-filtered issue searches, and recent-update listings exclude archived projects by default; direct project reads and mutations retain explicit-reference access to archived projects.
- Require explicit IDs for deletion commands.
- Log GraphQL `errors` even when the HTTP status is `200`.
- Redact authorization headers and token values in logs.
- Support `--json` for machine-readable output.

Project descriptions are limited to 255 Unicode characters by this CLI and map to the project’s short `description` field. Project-update bodies are separate status-update content, must be non-empty, and must use health `onTrack`, `atRisk`, or `offTrack`; `--body*` does not update the project description. Raw GraphQL accepts either a `.graphql` file or `-` for stdin; mutations remain dry-run by default. Raw documents are always parsed locally and can be schema-validated with `--schema`, `SCHEMA_PATH`/`LINEAR_SCHEMA_CACHE`, or the repository's verified revision-specific cache before any request is made.

## Output and errors

Commands that collect pages into a single array stop when they reach the requested limit or exhaust the results. If another page is needed but the cursor is missing or repeats, or the page cap is reached, the CLI reports `ConfigError` (exit `2`) instead of returning a partial array. This also stops writes that depend on an incomplete lookup, such as the duplicate check for `project create`.

Issue search, project lists and project dependency lists also validate pagination before returning a limited result. Missing or non-boolean `hasNextPage`, oversized pages and blank or repeated continuation cursors cause `ConfigError` (exit `2`). A short or empty page can still have more results. Follow the returned cursor while `hasNextPage` is true.

For `doc search --team` and `doc search --project`, narrow the search text or lower `--limit` if the four-page cap is reached.

## Authentication

### Interactive OAuth (recommended for local use)

Similar to Linear MCP login: authenticate once, then run commands without env vars.

1. Create an OAuth app at https://linear.app/settings/api/applications/new
2. Register redirect URI: `http://127.0.0.1:8787/callback`
3. Set `LINEAR_CLIENT_ID` (and optionally `LINEAR_CLIENT_SECRET`) in `.env`
4. Log in:

```bash
bun run linear -- auth login
bun run linear-admin -- auth login   # defaults to read,admin scope
bun run linear -- auth status --json
bun run linear -- auth logout
```

Credentials are stored at `~/.config/linear-cli/credentials.json` (override with `LINEAR_CREDENTIALS_FILE`). Access tokens refresh automatically.

The CLI can refresh credentials before sending a request. Queries may retry after HTTP 401 with refreshed credentials or after rate limits and transient server errors. The CLI never automatically retries a GraphQL document containing a mutation, including mixed documents sent through `linear-admin gql`. If a write fails, check the target in Linear before trying again.

### Named credential profiles (opt-in)

Use named profiles when you need to work with more than one Linear workspace. This does not change the existing authentication behavior: commands without `--profile` continue to use environment credentials and the legacy credentials file exactly as before.

```bash
# OAuth profile; complete the browser login for the intended workspace.
bun run linear -- --profile mirelo auth login

# API-key profile; reads the key from stdin so it is not exposed in shell history.
op read 'op://Employee/Client A Linear/API Key' | bun run linear -- --profile client-a auth profile add-key

# Select a profile for one command, or via LINEAR_PROFILE in a script.
bun run linear -- --profile mirelo issue get STU-123
LINEAR_PROFILE=client-a bun run linear -- issue search --team ENG

# List or remove profiles. OAuth removal succeeds only after remote revocation succeeds.
bun run linear -- auth profile list
bun run linear -- --profile client-a auth profile rename client-acme
bun run linear -- --profile client-a auth profile remove
```

Profiles are stored separately under `~/.config/linear-cli/profiles/`; no profile is chosen automatically. A selected profile takes precedence over `LINEAR_API_KEY`, `LINEAR_ACCESS_TOKEN`, and `LINEAR_CREDENTIALS_FILE`, which are ignored while it is selected, so a command never silently runs against a different workspace. Profile listings, status output, and debug logging never print credentials.

Creating a profile never overwrites one with the same name. Use `--replace` explicitly when rotating a profile credential.

### Environment variables (CI, scripting, overrides)

```bash
LINEAR_API_KEY=lin_api_...
LINEAR_ACCESS_TOKEN=...
LINEAR_CLIENT_ID=...
LINEAR_CLIENT_SECRET=...
```

Use only one request credential at a time via env:

- Personal API key: `Authorization: <LINEAR_API_KEY>`
- OAuth access token: `Authorization: Bearer <LINEAR_ACCESS_TOKEN>`

Env credentials take precedence over the stored OAuth session.

### Headless client credentials (`linear-admin`)

For CI or server use, enable client credentials on the OAuth app, then:

```bash
LINEAR_OAUTH_GRANT=client_credentials
LINEAR_OAUTH_SCOPE=read,admin
bun run linear-admin -- auth token --scope read,admin --print-env
```

Or fetch a token inline:

```bash
bun run linear-admin -- webhooks list --json
```

For shared/admin use, prefer OAuth with the smallest viable scopes. Do not request `admin` unless the command actually needs admin-level endpoints.

## Usage

For local development:

```bash
bun install
cp .env.example .env   # then set LINEAR_API_KEY or LINEAR_ACCESS_TOKEN

# issue workflow
bun run linear -- issue get STU-123
bun run linear -- issue update STU-123 --state Done
bun run linear -- issue update STU-123 --parent STU-993
bun run linear -- issue update STU-123 --parent none
bun run linear -- issue comment STU-123 --body-file ./comment.md
bun run linear -- issue create --team STU --project Transcriptor --title "Fix export flow"
bun run linear -- issue create --team STU --parent STU-993 --title "Fix child flow"
bun run linear -- doc get 1d4ba304cb49 --section "EST-006"

# admin workflow
bun run linear-admin -- webhooks list --json
bun run linear-admin -- teams list --include-archived
bun run linear-admin -- users list --admin

# mutations are dry-run by default on both entrypoints; add --apply to execute
bun run linear -- issue update STU-123 --state Done --apply
bun run linear-admin -- webhooks create --url https://example.com/hook --team TEAM_ID --resource Issue --apply
```

Quality checks:

```bash
bun run build
bun run typecheck
bun run test
bun run schema:check   # validates GraphQL documents against the pinned Linear schema
bun run smoke:global-install
bun run verify         # lint + types + format + tests + schema + smoke
```

`bun run verify` runs `schema:check --pinned` and ignores schema overrides for that step. It checks the SHA-256 in `src/graphql/schema-pin.ts` on every download and cache hit. The cache is `.cache/linear-schema-<commit>.graphql`. On mismatch, inspect and remove the affected file before retrying. The old unversioned cache is ignored.

For standalone `bun run schema:check`, `SCHEMA_PATH` reads a local file first. Otherwise `LINEAR_SCHEMA_URL` fetches an uncached custom schema. Both bypass the pin. `LINEAR_SCHEMA_CACHE` alone relocates the digest-checked pin.

To evaluate a candidate from [linear/linear](https://github.com/linear/linear):

```bash
ref=$(gh api repos/linear/linear/commits/master --jq .sha)
bun run schema:compare "$ref"
```

This separate advisory check prints the commit, failing document names and counts. Drift exits 0. An incomplete check, including a failed download, exits 2. To bump the pin after review, download `https://raw.githubusercontent.com/linear/linear/$ref/packages/sdk/src/schema.graphql`, run `shasum -a 256` on that file, update both `SCHEMA_PIN` fields and run `bun run verify`.

Against SDK revision `aacef3137086c3c57fd854227919e997e58f62dc`, three notification documents still fail validation. The rich list and get queries remain for older schemas. Their fallback queries and all eight triage mutations validate on both revisions. The third failure is `notificationsUnreadCount`. Static drift does not establish which schema a live workspace serves.

Set `LINEAR_ADMIN_AUDIT_LOG=./audit.jsonl` to record one redacted JSONL line per applied mutation.

### Create a batch of issues

Use `issue batch-create` for 1–50 issues on one team. Save a JSON specification such as `tickets.json` in a private directory outside the repository.

```json
{
  "team": "STU",
  "project": "Transcriptor",
  "issues": [
    { "key": "export", "title": "Ship export", "priority": "high" },
    { "key": "test", "title": "Test export", "parentKey": "export", "milestone": "Beta" }
  ]
}
```

`team` and `issues` are required. Optional `project` and `cycle` apply to the entire batch. Each issue needs a unique local `key` and a `title`. Use `parentKey` for another row, or `parent` for an existing issue identifier or UUID. The CLI orders parents before children and rejects cycles. Optional fields include `description`, `state`, `assignee`, `labels` (array), `priority`, `estimate` (integer), `dueDate` (YYYY-MM-DD) and `milestone` (requires a project).

```bash
linear --profile work issue batch-create --file tickets.json --json > plan.json
# Review the complete plan before applying.
linear --profile work issue batch-create --file tickets.json --plan plan.json --apply --json
```

Review the profile, workspace, user, team, generated UUIDs and exact input in `data`. The plan contains issue text. Keep it private. Apply re-resolves the specification and refuses changed inputs or previously used UUIDs. One batch uses one transaction and never splits into smaller writes. Blocking links are separate operations.

If the response is lost, recheck with the same `--file` and `--plan` without `--apply`. The CLI checks saved IDs before resolving names or the active cycle again. Inspect any existing issues before retrying. Keep the original plan because a fresh preview generates new UUIDs and can duplicate an earlier batch. Use `data.result` to match local keys to created identifiers and URLs.

### Update issues together

Use a private directory outside the checkout for the complete preview. Specify 1–50 unique current issue identifiers or UUIDs on one team. There is no search expansion.

```bash
linear --profile work issue batch-update STU-1 STU-2 --assignee me --cycle next --json > update.json
# Review the identity, team, each row and the exact IDs and input before approving.
linear --profile work issue batch-update STU-1 STU-2 --assignee me --cycle next --plan update.json --apply --json
```

Combine `--assignee` (me, name, email or ID), `--cycle` (active, next, name, number or ID on the issues’ team), `--priority`, `--due-date` (YYYY-MM-DD) and `--estimate` for one shared patch. Use separate plans for different owners. A changed assignee match or cycle rollover requires a fresh preview. Use `none` to clear a field. The plan includes unchanged rows for review. Only changed IDs enter the single `issueBatchUpdate` request. An all-unchanged batch returns `applied: false`.

For incremental label changes, repeat `--add-label` and `--remove-label` with team or workspace names or IDs. For example, preview with `linear --profile work issue batch-update STU-1 STU-2 --add-label release-ready --remove-label blocked --json > labels.json`. Review the resolved labels in `data.labels` and each row’s complete before and after `labelIds`. Use IDs for ambiguous names. Group parents, duplicate labels and conflicting requests are rejected. Multi-select siblings can coexist. To switch single-select siblings, remove the existing label in a separately reviewed batch first. The CLI verifies the full returned label set and reports an uncertain outcome if it differs.

Repeat the same arguments in the same order with `--plan` alone to recheck. Apply requires both flags and compares the full preview against a fresh read, including profile, workspace, viewer, UUIDs, timestamps and before/after values. A concurrent edit can still occur between the read and write because the mutation has no per-issue version condition. The CLI never splits or retries the write. If the result is uncertain, inspect each issue before considering a fresh preview.

Single and batch creates and updates accept integer estimates from 0 to 64 when estimation is enabled. Zero requires team support. The CLI sends the exact number. If Linear returns a different estimate, the write succeeded and the CLI exits with `EstimateAdjustmentError` listing requested and returned values. Do not retry. Inspect `error.details.adjustments` and `error.details.issues` in JSON for the differences and all written issues, including creation URLs and batch keys.

## Releasing

Maintainers publish from annotated version tags. The tag must match `package.json` version.

```bash
# 1. Confirm the @zenthor-hub scope is owned and trusted publishing is configured
#    on npmjs.com for zenthor-hub/linear-cli -> publish.yml

# 2. Bump version in package.json, commit, and tag
git tag v0.1.0
git push origin v0.1.0
```

The [Publish workflow](.github/workflows/publish.yml) runs on `ubuntu-latest`, verifies the repo, and publishes with npm provenance. Configure one of:

- **Trusted publishing (recommended):** add `zenthor-hub/linear-cli` with workflow `publish.yml` on [npmjs.com](https://www.npmjs.com). No `NPM_TOKEN` secret is required; provenance is generated automatically.
- **Token fallback:** add an `NPM_TOKEN` repository secret with publish access to `@zenthor-hub/linear-cli`.

## Implementation Guide

See [docs/implementation.md](docs/implementation.md).
