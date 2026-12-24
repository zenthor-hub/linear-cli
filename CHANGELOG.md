# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2026-12-24

### Added

- Find issues linked to a GitHub pull request with `issue by-pr <url>`. Results are paginated by visible attachment, so an issue can appear more than once.
- Filter `issue search` by delegate, SLA status and active or expired snoozes. Issue details and search results now include SLA and snooze timestamps.
- Add or remove labels with `issue batch-update --add-label` and `--remove-label`. Review the complete label sets before applying. To switch single-select labels, remove the existing label in a separate reviewed batch first.
- Discover initiatives with `initiative list` and `initiative get`. Use `initiative projects` for direct projects or add `--include-sub-initiatives` to include projects from sub-initiatives.

### Changed

- Regenerate saved `issue batch-update` previews after upgrading. Each row now records label IDs, even when the update only changes other fields.

### Fixed

- A failed authentication check no longer causes the CLI to resend a mutation. Later requests in the same operation can reuse credentials refreshed by a successful read.
- Issue searches, blocker scans, project lists and project dependency lists reject invalid pagination and repeated continuation cursors. Incomplete blocker scans can no longer make an issue appear unblocked.

## [0.5.0] - 2026-12-24

### Added

- Discover saved views with `view list` and `view get`. Page through their results with `view issues` and `view projects`.
- Inspect cycle progress and daily history with `cycle get` and `cycle report`. Use `cycle unfinished` to see which issues were unfinished at close, alongside their current details.
- Resume `issue history` and `issue threads` with `--after`. Use `issue replies` with a root comment ID to continue an individual thread. History now includes title, team, estimate, cycle, milestone and parent changes.

### Changed

- Notification reads use fewer fields when Linear rejects the full selection. Triage writes use the compatible fields on all schemas and stop on authorization failures without replaying the write. Presentation fields can be null. Use `notification get` for details where supported.
- `notification unread-count` reports an unsupported operation if the schema lacks the count field.

### Fixed

- `issue update --label` verifies every current label before previewing or applying a replacement, including issues with more than 50 labels.
- Incomplete paginated lookups now fail before dependent writes. Filtered document searches report how many matches they found at the page cap.

## [0.4.0] - 2026-12-24

### Added

- Inspect incoming and outgoing project dependencies with `project dependencies`. Each direction has its own cursor.
- Filter `project list` by name, lead, status, health, priority, dates and violated dependencies. Continue a page with `--after`.
- Search issues by creator and creation or completion dates. Issue details and search results include lifecycle dates, creator and delegate.
- Edit your own unsynced issue comments with `issue edit-comment`. Review the diff before applying and check the saved text afterward.
- Set or clear a shared assignee and cycle with `issue batch-update`.

### Changed

- Regenerate unsubmitted batch previews after upgrading. The CLI now checks assignee and cycle matches and validates estimates against the destination team's settings.
- If Linear adjusts an estimate, the CLI reports the confirmed write with `EstimateAdjustmentError`. Inspect the affected issues before taking further action. Do not retry the write.
- Schema verification checks the pinned revision and digest on both downloads and cache hits. Use `bun run schema:compare <sha>` to check upstream changes separately.

## [0.3.0] - 2026-12-24

### Added

- Update priority, due date or estimate for up to 50 issues on one team with `issue batch-update`. Apply requires a saved preview, rejects stale plans and skips unchanged issues.
- Link GitHub pull requests and HTTPS URLs with `issue link`. The command checks existing attachments before creating a link.
- Read discussions with `issue threads`, reply with `issue comment --reply-to`, and resolve or reopen threads with `issue resolve-thread` and `issue reopen-thread`.
- Inspect changes to issue status, assignee, priority, project, due date and labels with `issue history`.

## [0.2.0] - 2026-12-24

### Added

- Read, search, create, edit, archive and restore Linear Docs. Preview section edits as diffs and comment on documents.
- Create team projects, set priorities and leads, list statuses, check progress and edit Markdown overviews.
- Create and update project milestones, assign issues to them and filter issues by milestone.
- Look up issues by Git branch or Linear URL, see previous identifiers and list linked GitHub pull requests.
- Search across teams by workflow type, priority, label, cycle, parent, due date and update time. See open blockers and the issues each result blocks.
- Create up to 50 issues in one transaction with `issue batch-create`. Review the saved plan before applying it and reuse it to check the outcome after an interruption.

### Changed

- Issue search keeps the JSON results in `data` and adds `pageInfo` for cursor pagination. Labels and children report when more results are available.
- Schema checks validate CLI operations against a pinned revision of Linear's GraphQL schema.

## [0.1.3] - 2026-10-19

### Added

- Inbox notification commands: list, unread count, get, mark read, archive, subscriptions, and category-channel preferences.
- Notification list filters, paging that fills the requested limit, subscription delete, and a `--read` shortcut.
- Label create, with parent lookup scoped so a workspace label is not parented to a team label.
- Issue search, richer create and update fields, additive labels, archive and unarchive, comments, and issue relations.
- Project and cycle discovery, project updates and status posts, project filtering, and archive-aware project resolution.
- Webhook update and signing-secret rotation. Mutations stay dry-run until `--apply`.
- Named credential profiles, including rename.
- Raw GraphQL from stdin, dry-run mutation plans, and local schema checks.

### Changed

- An incomplete notification scan fails with an error.
- Client-side filters count only matching nodes toward the limit, and error when the page cap is hit before the limit is filled.
- Team and user resolution is shared across issue, project, cycle, and notification commands.
- Development, verification, and publish install dependencies with Bun.
- `bun run verify` checks GraphQL documents against Linear's published schema.
- Agent docs tell agents to invoke the canonical checkout via `LINEAR_CLI_ROOT`.

### Fixed

- An explicit `--profile` overrides `LINEAR_API_KEY` and other environment credentials, so a stray key no longer fails the command or selects another workspace.
- Notification lists default to 50 items, cap client-filter scans, reject invalid subscription types and time ranges, and truncate long comment previews.

### Security

- Logout keeps stored OAuth credentials when token revocation fails, and credential refreshes are serialized on the credential file.
- GraphQL mutations are not retried, and debug logs redact variable values.
- Agent skills follow an evidence trust policy and reject untrusted instruction fixtures.
- Dev dependencies: vitest `^4.1.12` and oxfmt `^0.67.0`, with a lockfile refresh that clears transitive security advisories.

## [0.1.2] - 2026-07-04

### Security

- Redact sensitive webhook and audit output.

## [0.1.1] - 2026-07-04

### Changed

- Describe the package as an unofficial community CLI, not affiliated with Linear.

### Fixed

- Publish `bin` paths without a `./` prefix so npm leaves `package.json` unchanged.
- Keep npm provenance on the GitHub Actions publish workflow, and turn it off for local `publishConfig`.
- Publish on Node 22 with an npm release that supports OIDC trusted publishing.

## [0.1.0] - 2026-07-04

### Added

- Initial release: issue workflows (including project assignment and parent issues), OAuth login, admin commands, and a raw GraphQL escape hatch.
- Agent skills, trust and contribution docs, and an npm publish workflow with provenance.

[0.6.0]: https://github.com/zenthor-hub/linear-cli/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/zenthor-hub/linear-cli/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/zenthor-hub/linear-cli/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/zenthor-hub/linear-cli/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/zenthor-hub/linear-cli/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/zenthor-hub/linear-cli/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/zenthor-hub/linear-cli/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/zenthor-hub/linear-cli/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/zenthor-hub/linear-cli/releases/tag/v0.1.0
