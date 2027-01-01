# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Each release
is tagged `vX.Y.Z` on `main` and published as a GitHub release with the matching section
below as its notes.

## [Unreleased]

### Added

- The Domains tab marks domains whose data is out of date.
- Shared domains with a problem appear under Needs Attention.
- `resources.githubDeployBranch` names the production branch of a GitHub Actions deploy workflow.

### Changed

- Signing out ends only the current browser's session, and works offline.
- Resources no longer carry a status badge, which was always Healthy.
- Recent Snapshots leaves out domain figures, which the Domains tab shows.
- Costs below one cent show as <$0.01.
- Refunds and credits appear as negative cost lines and count in the totals.
- Failed checks name the network problem, such as an unknown host or a refused connection.
- GitHub Actions status and deploy status follow the repository's default branch.
- Amplify deploy status follows the latest finished build. Grant the collector
  `amplify:ListJobs`, or the status stays Unknown and the run reports an error.
- GitHub Actions needs attention while any workflow's latest run is a failure.
- "View detail" on an app card opens the App Detail tab.

### Fixed

- Recent Snapshots drops a collection failure once the collector recovers.
- A failed Cloudflare registrar lookup is reported and keeps the last known expiry date.
- The landing page fits narrow phone screens without scrolling sideways.
- `npm run db:up` restores local sign-in after `.env.local` was deleted.
- `npm run db:up` applies new migrations to an existing local database.
- The demo shows the same figures in its cards, tables and charts.
- Sync times from another year show their year.
- A failed collector run no longer moves that collector's Last synced time.
- Collectors and repositories removed from the config leave the dashboard.
- DNS records disappear from the Domains tab when a zone's last record is removed.
- An unreadable domain expiry date shows as Unknown instead of breaking the Domains tab.
- Days until a domain expires count from today, even when its last reading is older.
- The Spend chart's axis shows exact labels when spend is a few cents.
- A cost line stays listed when its newest amount cannot be read.
- A month without cost data shows as Unknown instead of $0.00.
- AWS costs billed in another currency are no longer shown as US dollars.
- Resend domains beyond the account's first hundred are found.
- AWS costs include every service of accounts whose cost report spans several pages.
- A domain with zones in several Cloudflare accounts reports its active zone.
- Cloudflare Pages deploy status skips commits that were not built.
- A failed Cloudflare Pages request no longer shows as a failed deployment.
- A domain group naming an unknown project is rejected before anything is collected.
- Collection continues when old data of a removed project cannot be deleted.
- A collector run stops at once when its hub Supabase credentials are unusable.
- Old snapshots are kept when a collector run could not save its results.
- A collector run whose results could not be saved appears on the Collectors tab.
- Health checks are saved for every site when one of them cannot be reached.
- Cancelled GitHub Actions runs and Cloudflare Pages deployments no longer count as failures.
- A failed GitHub request for an earlier attempt no longer hides the repository's figures.
- Re-runs of older workflow runs stay counted in the daily GitHub Actions minutes.
- GitHub Actions counts include each workflow run once.
- A Supabase aggregate RPC can report several metrics for the same resource.
- Placeholders in a project's name, slug or public URL show their resolved values on the dashboard.
- Blank `AWS_REGION`, `GH_ACTIONS_TOKEN` and health-check URL values fall back to their defaults.
- A fixed Cloudflare Pages deploy or GitHub collection error clears on the next collector run.
- A GitHub request error no longer shows the project's deploy as failed.
- Resend domains still being verified show as needing attention instead of failed.
- Aggregate RPC rows with an unrecognized status show as needing attention instead of healthy.
- Domains written with capital letters in the collector config show their details.
- Cloudflare Pages status follows the latest production deployment, not a newer preview.
- A domain keeps its zone and DNS details when Cloudflare refuses the registrar lookup.
- Domains with more than 100 DNS records are read in full.
- A GitHub rate limit is no longer reported as a missing deploy workflow.
- Several Resend domains no longer run into Resend's request limit.
- Supabase URLs written with a trailing slash work in the collector.
- An app shows only its own collector errors, and they clear once it is collected again.
- A failed Supabase health check stays visible beside the app's aggregate counts.
- A domain shows as failed when its latest Cloudflare collection failed.
- OpenAI usage lists only keys and models from the latest collection.
- OpenAI keys sharing a label are listed and counted separately.
- OpenAI spend from last month no longer shows as this month's.
- GitHub Actions usage shows when its figures were collected, not a later failed attempt.
- Response-time charts leave out failed checks.
- Uptime history covers all 30 days however many checks were stored.
- Response-time charts show days that have no reading on either side.
- The response-time summary says "last" when today has no reading yet.
- Exact uptime percentages no longer show 0.01 too low.
- Domain expiry dates are the same in every time zone.
- The dashboard shows no figures until its data has loaded.
- "Refresh now" waits for a load already in progress.
- Repeated errors and snapshots no longer linger after switching apps.
- Stale badges keep provider rows on one line.
- The sign-in form no longer keeps the password after signing in.
- Last month's cost stays visible before the new month has any costs.
- The collector's failure alert lists each failed health check once.
- `npm run db:up` reports a rejected login password instead of calling the user existing.

### Security

- The health-check bypass header goes only to projects that ask for it, never to other sites. Set
  `resources.healthCheckBypassHeader` to `true` on each project that needs it.
- The example aggregate RPC can be called only with the service-role key. Run its `revoke` and
  `grant` lines in every watched app that uses it.

## [1.12.1] - 2026-12-25

### Changed

- The self-hosting guide explains how Supabase's GitHub integration applies migrations on upgrade.

## [1.12.0] - 2026-12-25

### Added

- Spend, OpenAI usage and GitHub Actions runtime chart by day, week, month or year. Apply migration
  012 before running the collector.
- App Detail charts each project's uptime percentage by day, week, month or year.

### Changed

- Usage charts show what each period used instead of the rolling total on each collection day.

### Fixed

- Dependabot and CodeQL runs no longer crowd a repository's own runs out of its GitHub Actions counts.

## [1.11.0] - 2026-12-25

### Added

- AWS app backends report a Lightsail instance's state, failed status checks and CPU use. List
  instances in `lightsailInstances` and grant the collector `lightsail:GetInstance` and
  `lightsail:GetInstanceMetricData`.

### Security

- Development tooling and the docs site build use dependencies patched for published advisories.

## [1.10.2] - 2026-12-09

### Security

- Development tooling uses cross-spawn 7.1.2.

## [1.10.1] - 2026-12-09

### Fixed

- Failed Dependabot and CodeQL default-setup runs no longer mark a project's GitHub Actions as failed.
- Failed GitHub Actions runs in monitored repositories no longer fail the collector workflow.

## [1.10.0] - 2026-11-29

### Changed

- Cloudflare Pages builds allow a custom-domain or self-hosted `VITE_SUPABASE_URL` in the CSP. On
  Amplify, run `npm run headers` with that URL set, commit `customHttp.yml`, and set the
  `VITE_SUPABASE_URL` repository variable for CI.

### Fixed

- The daily spend chart and last-month total cover the whole billing period on large fleets.
- Domains removed from the collector config leave the Domains tab on the next collector run.

## [1.9.0] - 2026-10-20

### Changed

- `collect:http` runs the collector's HTTP check, including bypass headers and `${ENV_VAR}` placeholders.
- The hub Supabase health check uses `HUB_SUPABASE_SECRET_KEY`; collectors no longer read `VITE_SUPABASE_ANON_KEY`.
- An `openAi.usageLookbackDays` above 31 now fails the collector run. Lower it to 31 or less.

### Fixed

- The collector refuses to write to the hub while running from `projects.example.json`.
- OpenAI spend counts every OpenAI project that bills the same line item.
- The daily spend chart no longer dips and spikes after a partially failed collection.
- Usage trend charts cover the full 30-day window instead of roughly the last week.
- Domains and project details hide DNS records and resources the collector stopped reporting.
- Local stacks let the inventory sync delete retired resources. Apply migration `011_service_role_resource_delete_privilege.sql`.

### Security

- Update the docs-site Astro dependency past a high-severity `http-cache-semantics` advisory.

## [1.8.0] - 2026-10-17

### Added

- The collector workflow can assume an AWS role through GitHub OIDC.

### Security

- Update the docs-site dependencies past a high-severity `devalue` serialization advisory.
- Amplify and Cloudflare Pages deployments send a content security policy and security headers.

## [1.7.11] - 2026-09-30

### Fixed

- The contributing guide and project site now state that Vitest globals are off, and the environment variable reference lists the dashboard Supabase variables the collector needs.

## [1.7.10] - 2026-09-30

### Changed

- The README links to the live demo and documentation site and shows license and latest-release badges.

## [1.7.9] - 2026-09-16

### Security

- Update the docs-site dependencies to patch a critical Astro image-optimization remote code execution, an Astro
  base-path authorization bypass, and high-severity `sharp`, `svgo`, and `js-yaml` vulnerabilities.
- Update the application build and test dependencies to patch high-severity `fast-uri` and `js-yaml`
  vulnerabilities and a moderate `@vitest/mocker` path traversal.


## [1.7.8] - 2026-08-28

### Added

- Add a StackVitals project-site link to the public demo header.

### Changed

- Update the English and Chinese setup references for the current Hub Supabase secret,
  config-synchronized project inventory, redirect-aware health checks, and migrations 009–010.


## [1.7.7] - 2026-08-28

### Fixed

- Uptime history now renders missing days as quiet neutral segments instead of dense dashed outlines.


## [1.7.6] - 2026-08-28

### Fixed

- Reachable Amplify development branches no longer appear as unhealthy solely because their stage is `DEVELOPMENT`.


## [1.7.5] - 2026-08-28

### Fixed

- Resource writes now support the same provider resource appearing in multiple configured projects. Apply migration `010_project_scoped_resource_identity.sql` before the next collector run.


## [1.7.4] - 2026-08-28

### Changed

- Collector configuration now owns the active project and provider inventory, removing retired provider data from the dashboard and supporting deployment-origin health checks that stop before a protected custom-domain redirect.

### Fixed

- Cloudflare registrar status now reads the API's `current_registrar` field, HTTP summaries count only healthy checks as passed, and transient Supabase `PGRST303` clock-skew responses are retried once.


## [1.7.3] - 2026-08-28

### Fixed

- A failed collector run no longer keeps failing every later run through its own GitHub Actions metrics.


## [1.7.2] - 2026-08-28

### Fixed

- Collector writes now require `HUB_SUPABASE_SECRET_KEY` with a Supabase `sb_secret_` key for privileged REST access. Rename the previous Hub secret before the next collector run.

## [1.7.1] - 2026-08-28

### Fixed

- Collector writes and snapshot pruning now work with Supabase `sb_secret_` keys instead of failing with `PGRST301` JWT errors.

## [1.7.0] - 2026-08-27

### Changed

- Collector writes now accept Supabase `sb_secret_` keys as well as legacy JWT service-role keys.

## [1.6.1] - 2026-08-23

### Changed

- The project site now documents the Node.js requirement, deploy adapters, AWS backend collector, database migrations, and read architecture.

### Fixed

- The dashboard no longer refuses to render the whole page when a snapshot row carries a status the frontend does not recognise.

## [1.6.0] - 2026-08-23

### Added

- Collector support for apps whose auth and data live on AWS: `cognitoUserPoolId`, `dynamoDbTables`, and an optional `awsBackendRegion` report the Cognito user pool's availability and estimated user count beside each DynamoDB table's status, item count, and size. Grant the collector's AWS credentials read-only `cognito-idp:DescribeUserPool` and `dynamodb:DescribeTable` on the configured ARNs.
- `collect:status` now exits non-zero when a run contains a hard failure, so GitHub emails the owner when a scheduled run fails.
- Snapshot retention: each collector run deletes snapshot, cost, health-check, and collector-run rows older than `SNAPSHOT_RETENTION_DAYS` (default 90, minimum 31).
- Cost Explorer collection can be turned off with `"aws": { "costExplorerEnabled": false }` in the collector config.

### Changed

- The supported Node.js version is now 24.18.1; Node 22 is no longer tested.

### Removed

- The always-zero `resend_verification_email_*_count` metrics and the `resendVerificationCategory` config field that selected them. Apply migration `008_drop_resend_delivery_metrics.sql` to delete the retired rows.

### Fixed

- A provider whose stored sync timestamp could not be parsed no longer crashes the dashboard render.
- A provider now reports the worst status among the resources it is still collecting, instead of whichever reading was written last.

### Security

- Updated the transitive `nanoid` and `js-yaml` build dependencies to patched releases.

## [1.5.0] - 2026-07-30

### Added

- "Needs Attention" panel listing each failing or warning check with its project, provider, and error detail, where every row opens that project's detail view.
- 30-day history on project cards and in App Detail: a median response-time sparkline and a daily uptime strip, with days the collector never ran shown as no-data rather than outages.
- Daily spend chart on the Costs tab, and usage trend charts for OpenAI tokens and GitHub Actions runtime minutes on the Usage tab.
- Staleness badge on provider rows showing how old a collector's data is.
- "Stack Status Hub" subtitle in the dashboard header and sign-in screen, the browser tab title, and the landing pages (English and Chinese).
- `npm run db:up` starts a local Supabase stack with a dashboard login user and a git-ignored `.env.local`, alongside `db:down`, `db:reset`, and `dev:local`.
- `npm run db:up:demo` seeds the local database with fictional data covering every dashboard state, alongside `db:reset:demo` and `db:demo`.
- Migration `007_history_indexes.sql` adds timestamp indexes to `health_checks`, `metric_snapshots`, and `cost_snapshots`. Apply it to keep the history views fast.

### Changed

- Timestamps use a 24-hour clock.
- Costs are account-level throughout: `CollectorCost` drops its project field and the Costs tab no longer filters by project.
- Data is considered stale after 36 hours instead of 24.

### Fixed

- A provider known only from a resource-inventory row now reports "Unknown" instead of "Healthy" until a health check or metric arrives.

### Security

- Upgraded `vitest` 4, `eslint` 10, `astro` 7, `@astrojs/starlight`, and `sharp` 0.35 to clear all open advisories in the dashboard and the docs site.

## [1.4.0] - 2026-07-19

### Added

- Deploy status for projects deployed by a GitHub Actions workflow: set `githubDeployWorkflow` in the collector config to report that workflow's latest run.
- Deploy status for Cloudflare Pages projects: set `cloudflarePagesProject` in the collector config to report the latest production deployment.

### Fixed

- Cloudflare Pages deploy status no longer reports "no production deployments" when recent preview deployments crowd the production one out.
- A transient GitHub Actions deploy-workflow error no longer discards that repository's other workflow-run data.

## [1.3.0] - 2026-07-17

### Added

- Live Demo link to the hosted demo at [stackvitals.app](https://stackvitals.app) on the project-site landing page (English and Chinese).

### Changed

- Show CI and docs-deploy status badges at the top of the README instead of the bare stackvitals.dev link.

## [1.2.0] - 2026-07-16

### Added

- Chinese (zh-CN) documentation for the project site, covering all guides, references, and about pages.
- Demo badge next to the brand heading when the dashboard is running in demo mode.
- Docs link in the site header navigation.

### Changed

- Use colored logo in the project site instead of monochrome.

### Fixed

- Escape backslashes in GitHub Actions step summary table cells so Markdown renders correctly.

## [1.1.0] - 2026-07-14

### Added

- Project site with landing page and docs, built with Astro Starlight in `site/`, deployed to GitHub Pages at [stackvitals.dev](https://stackvitals.dev).
- `dev:demo` script for running the dev server with fictional demo data and no auth required.

### Changed

- Replace logo with stack-and-heartbeat design and update favicon to match.

## [1.0.0] - 2026-07-12

Initial public release of StackVitals — a self-hosted, single-owner operations dashboard
that surfaces uptime, deploy health, provider status, month-to-date cloud cost, and AI/CI
usage for a handful of personal web projects, without copying raw app data out of the
source projects.

### Added

- Vite + React + TypeScript frontend that reads pre-aggregated rows from Supabase and renders
  deploy health, uptime, provider status, domain health, usage roll-ups, collector
  diagnostics, and month-to-date vs. last-month cost across Detail / Collectors / Usage /
  Costs tabs.
- Node collector pipeline built on a single `ProviderAdapter` contract, run on a schedule
  from GitHub Actions, writing append-only snapshots back to Supabase.
- Collector adapters: HTTP health, AWS Amplify deploy status, AWS Cost Explorer, Supabase
  project health, watched-app Supabase aggregates (count-only RPC — never raw records),
  Resend domain verification, OpenAI usage, GitHub Actions usage, and Cloudflare domains.
- Config-driven, à-la-carte setup: adapters activate only when their credentials are present,
  and `projects.config.json` resolves `${ENV_VAR}` placeholders so no secrets or real
  resource ids are committed. Cloudflare domain groups may omit `projectSlug` to stay
  account-level.
- Single-owner access model: a comma-separated email allowlist gates the frontend and
  Supabase RLS restricts reads to allow-listed accounts.
- Demo mode (`VITE_DEMO_MODE`) with fictional data and a screenshot capture script for
  auth-free public screenshots.
- CI workflow (tests, lint, build) and a scheduled collector workflow, both writing a summary
  to the GitHub Actions job summary.
- Self-hosting guide and contributing guide (including how to add a new adapter).

[Unreleased]: https://github.com/SteveWang92/stackvitals/compare/v1.12.1...HEAD
[1.12.1]: https://github.com/SteveWang92/stackvitals/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/SteveWang92/stackvitals/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/SteveWang92/stackvitals/compare/v1.10.2...v1.11.0
[1.10.2]: https://github.com/SteveWang92/stackvitals/compare/v1.10.1...v1.10.2
[1.10.1]: https://github.com/SteveWang92/stackvitals/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/SteveWang92/stackvitals/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/SteveWang92/stackvitals/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/SteveWang92/stackvitals/compare/v1.7.11...v1.8.0
[1.7.11]: https://github.com/SteveWang92/stackvitals/compare/v1.7.10...v1.7.11
[1.7.10]: https://github.com/SteveWang92/stackvitals/compare/v1.7.9...v1.7.10
[1.7.9]: https://github.com/SteveWang92/stackvitals/compare/v1.7.8...v1.7.9
[1.7.8]: https://github.com/SteveWang92/stackvitals/compare/v1.7.7...v1.7.8
[1.7.7]: https://github.com/SteveWang92/stackvitals/compare/v1.7.6...v1.7.7
[1.7.6]: https://github.com/SteveWang92/stackvitals/compare/v1.7.5...v1.7.6
[1.7.5]: https://github.com/SteveWang92/stackvitals/compare/v1.7.4...v1.7.5
[1.7.4]: https://github.com/SteveWang92/stackvitals/compare/v1.7.3...v1.7.4
[1.7.3]: https://github.com/SteveWang92/stackvitals/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/SteveWang92/stackvitals/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/SteveWang92/stackvitals/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/SteveWang92/stackvitals/compare/v1.6.1...v1.7.0
[1.6.1]: https://github.com/SteveWang92/stackvitals/compare/v1.6.0...v1.6.1
[1.6.0]: https://github.com/SteveWang92/stackvitals/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/SteveWang92/stackvitals/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/SteveWang92/stackvitals/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/SteveWang92/stackvitals/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/SteveWang92/stackvitals/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/SteveWang92/stackvitals/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/SteveWang92/stackvitals/releases/tag/v1.0.0
