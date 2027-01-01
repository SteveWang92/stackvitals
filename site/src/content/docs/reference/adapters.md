---
title: Adapters
description: Full reference for every supported collector adapter — what it collects, required credentials, and minimum permissions.
---

Adapters are credential-gated, so a fresh clone with nothing but a project config still runs the
HTTP-health adapter alone. AWS credentials enable Cost Explorer by default; disable it with the
config switch below when those credentials do not include cost access.

## Adapter reference

| Adapter | Collects | Credentials | Minimum permissions |
|---|---|---|---|
| HTTP health | Public URL up/down, response time | None (just the project's public URL) | — |
| Amplify | Deploy status, branch, latest build | AWS access key/secret, region | `amplify:GetApp`, `amplify:GetBranch` and `amplify:ListJobs` on the configured app |
| AWS Cost Explorer | Account-level month-to-date / last-month cost per AWS service | AWS access key/secret, region | Read-only Cost Explorer access |
| AWS app backend | Cognito pool availability/user estimate, DynamoDB table status/count/size, and Lightsail instance state/checks/CPU | AWS access key/secret, resource IDs, optional region | `cognito-idp:DescribeUserPool` and `dynamodb:DescribeTable` on configured resources; `lightsail:GetInstance` and `lightsail:GetInstanceMetricData` on `*` |
| Supabase project health | Reachability of the hub's own project | Hub Supabase URL + `sb_secret_` key | The hub's own secret key |
| Watched-app Supabase aggregate | Count-only aggregate stats from a custom RPC | App's Supabase URL, anon key, service-role key, RPC name | Service-role key (count-only RPC — never raw reads) |
| Resend | Sending-domain verification status | Resend API key | Full access API key (Resend has no read-only key; a full-access key can also send email) |
| OpenAI usage | Token totals, request counts, cached tokens, spend by key/model | OpenAI admin API key | Admin key (required by usage endpoints) |
| GitHub Actions | Workflow run counts, latest status, branch, duration, optional deploy status | Repo `owner/repo` mapping + read token | Actions: read |
| Cloudflare Pages | Latest production deployment status | Cloudflare API token + account ID | Read-only account access to Pages |
| Cloudflare domains | Zone status, DNS record counts, apex/www/MX, registrar expiry | Cloudflare API token, optional account ID | Read-only token scoped to zones/DNS |

## Adapter details

### HTTP health

Probes your project's public URL. No credentials needed — just set `publicUrl` in the project
config. Optionally override with `resources.healthCheckUrl` when the public URL is behind
Cloudflare Bot Fight Mode. Set `resources.healthCheckFollowRedirects` to `false` when a
deployment-origin redirect itself should count as healthy instead of following it to a protected
custom domain.

Custom headers (`HTTP_HEALTH_CHECK_HEADER_NAME` / `HTTP_HEALTH_CHECK_HEADER_VALUE`) can be sent
to work around Super Bot Fight Mode (Pro plan) via a WAF Skip rule. Free-plan Bot Fight Mode
cannot be bypassed this way — use a non-Cloudflare URL for the health check instead. The header is
sent only for projects that set `resources.healthCheckBypassHeader` to `true`, and is dropped when a
redirect leaves the site.

### Amplify

Reads deploy status from the branch's latest finished build; running and cancelled builds are
skipped. Without `amplify:ListJobs` the deploy status is Unknown and the run reports an error.
Config fields: `resources.amplifyAppId`, `resources.amplifyBranchName`, region via
`AWS_REGION`.

### AWS Cost Explorer

Collects account-level month-to-date and last-month costs broken down by AWS service. Costs stay
account-level (`project_id` null) — the dashboard does not guess per-project splits.

It is enabled by default when AWS credentials are present. Set
`"aws": { "costExplorerEnabled": false }` when those credentials intentionally omit Cost Explorer
access.

### AWS app backend

Reads aggregate metadata for apps whose backend uses Cognito, DynamoDB, or a Lightsail server. Configure
any of `resources.cognitoUserPoolId`, `resources.dynamoDbTables`, and
`resources.lightsailInstances`, and optionally `resources.awsBackendRegion`. The adapter uses only
`DescribeUserPool`, `DescribeTable`, `GetInstance`, and `GetInstanceMetricData`; it never lists
users or reads table items. Failed status checks and CPU cover the last 24 hours.

### Supabase project health

Checks reachability of the hub's own Supabase project. Set `resources.supabaseProjectRef` and
`"hubSupabase": true` on the hub's project in config; the URL and key are the hub's
`VITE_SUPABASE_URL` and `HUB_SUPABASE_SECRET_KEY`. Without the project ref the check is skipped.

### Watched-app Supabase aggregate

Calls a count-only aggregate RPC that you define in the watched app's own Supabase project.
See `docs/examples/app-aggregate-rpc.sql` in the repo for an example RPC. The collector never
reads raw tables — only the RPC's aggregate output.

Set `resources.supabaseProjectRef`, `resources.supabaseAggregateRpcName`, `resources.supabaseUrl`,
and `resources.supabaseServiceRoleKey`; the adapter is skipped unless all four are present.

### Resend

Checks sending-domain verification status.

Aggregate delivery counts are **not** collected, and are not planned. Resend has no analytics or
statistics endpoint: `GET /emails` returns raw per-message rows — recipient addresses and subjects —
with no date or tag filter, so counting deliveries would mean paging the account's entire send
history and reading exactly the data this tool promises never to touch. The only aggregate path
Resend documents is streaming webhook events into a database you run yourself, which requires an
always-on receiver. Both conflict with the project's non-goals.

### OpenAI usage

Collects token totals, request counts, cached-token counts, and spend by API key and model.
Requires an admin API key. Optional `apiKeyLabels` in config provide display names for key IDs.

### GitHub Actions

Collects workflow run counts, latest status/conclusion, trigger type, branch, and duration
totals. Uses the built-in `GITHUB_TOKEN` for the collector's own repo; private cross-repo
collection needs a PAT with Actions read access. Runtime minutes are derived from run durations,
not GitHub billing endpoints. GitHub-managed `dynamic` runs, such as Dependabot updates and
CodeQL default setup, are excluded.

The status looks at each workflow's latest result on the default branch, so a failing workflow shows as needing attention
until that same workflow succeeds or leaves the lookback. Cancelled runs are ignored.

Set `resources.githubRepository` to `owner/repo`. To use one workflow as the project's deploy
status, set `resources.githubDeployWorkflow` to its workflow file name, such as
`deploy-site.yml`. Its runs on the repository's default branch count, or on the branch named in
`resources.githubDeployBranch`; without either in the lookback, as when tags trigger
it, a workflow uses its latest run outside pull requests. Set `resources.githubActionsEnabled` to `false` to disable GitHub collection
for a mapped repository.

### Cloudflare Pages

Set `resources.cloudflarePagesProject` to the Pages project name. With
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` present, the collector reports the latest
production deployment; preview deployments are excluded.

### Cloudflare domains

Collects zone status, DNS record counts, apex/www/MX presence, proxied record counts, registrar
name, and expiration days. Domain groups may omit `projectSlug` to stay account-level. Account ID
enables registrar expiration lookup when available.
