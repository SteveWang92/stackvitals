import type { ProjectSlug, StatusLevel } from '../../types';
import type { CollectorAdapterResult, CollectorDailyMetric, CollectorMetric, CollectorResource, ProviderAdapter } from '../types';
import { getErrorMessage } from '../errorMessage';
import { deriveResultStatus } from './resultStatus';

export interface GitHubActionsTarget {
  projectSlug: ProjectSlug;
  owner: string;
  repo: string;
  // Workflow file name (e.g. "deploy-site.yml") whose latest run is reported as the
  // project's deploy status, for projects deployed via GitHub Actions instead of Amplify.
  deployWorkflow?: string;
  // Branch that workflow deploys production from; the repository's default branch when omitted.
  deployBranch?: string;
}

export interface GitHubWorkflowRun {
  id: number;
  workflowId: number;
  workflowName: string;
  status: string;
  conclusion: string | null;
  event: string;
  branch: string;
  runStartedAt: string | null;
  updatedAt: string | null;
  /** Which attempt the times above describe. Above 1 for a run that was re-run. */
  attempt: number;
}

/** GitHub lists at most this many runs for a filtered query. */
export const MAX_LISTED_RUNS = 1000;

export interface GitHubActionsClient {
  getDefaultBranch: (input: { owner: string; repo: string }) => Promise<string>;
  // Every run created in that time, newest first, up to MAX_LISTED_RUNS.
  listWorkflowRuns: (input: { owner: string; repo: string; since: string; until?: string }) => Promise<GitHubWorkflowRun[]>;
  getWorkflowRunAttempt: (input: { owner: string; repo: string; runId: number; attempt: number }) => Promise<GitHubWorkflowRun>;
  // Latest runs of one workflow file, newest first. Resolves null when the workflow
  // does not exist (or the token cannot see it), so misconfiguration is reportable.
  listWorkflowRunsForWorkflow: (input: {
    owner: string;
    repo: string;
    workflow: string;
    branch?: string;
    limit: number;
  }) => Promise<GitHubWorkflowRun[] | null>;
}

export interface GitHubActionsOptions {
  client: GitHubActionsClient;
  now?: Date;
  lookbackDays?: number;
  runLimit?: number;
}

interface TargetCollection {
  target: GitHubActionsTarget;
  // The newest runs, up to the run limit, which the recent counts cover.
  runs: GitHubWorkflowRun[];
  // Every run of the lookback on the default branch, so a busy workflow cannot push another one's result out of sight.
  statusRuns: GitHubWorkflowRun[];
  // undefined: no deploy workflow configured, or its runs could not be read; null: configured but not found.
  deployRuns?: GitHubWorkflowRun[] | null;
}

const deployRunLimit = 20;

/** How long after its first attempt GitHub lets a run be re-run. */
const RERUN_WINDOW_MS = 30 * 86_400_000;

function lookbackStart(options: GitHubActionsOptions): string {
  const now = options.now ?? new Date();
  const lookbackDays = Math.max(1, Math.floor(options.lookbackDays ?? 30));

  return new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();
}

function runLimit(options: GitHubActionsOptions): number {
  return Math.min(100, Math.max(1, Math.floor(options.runLimit ?? 50)));
}

function repositoryName(target: GitHubActionsTarget): string {
  return `${target.owner}/${target.repo}`;
}

function conclusionStatus(run: GitHubWorkflowRun | undefined): StatusLevel {
  if (!run) {
    return 'unknown';
  }

  if (run.status !== 'completed') {
    return 'warning';
  }

  if (run.conclusion === 'success' || run.conclusion === 'skipped' || run.conclusion === 'neutral') {
    return 'healthy';
  }

  return 'failed';
}

/** Cancelling a run, as a newer push does, leaves the result before it standing. */
function isFailedRun(run: GitHubWorkflowRun): boolean {
  return (
    run.status === 'completed' && Boolean(run.conclusion) && !['success', 'skipped', 'neutral', 'cancelled'].includes(run.conclusion ?? '')
  );
}

/**
 * The most recent run with a result. In-progress and queued runs, such as the collector's own, come
 * last so the reported status does not flicker to "warning".
 */
function latestRunWithResult(runs: GitHubWorkflowRun[]): GitHubWorkflowRun | undefined {
  const candidates = runs.filter((run) => run.conclusion !== 'cancelled');

  return candidates.find((run) => run.status === 'completed') ?? candidates[0];
}

function durationSeconds(run: Pick<GitHubWorkflowRun, 'runStartedAt' | 'updatedAt'>): number {
  if (!run.runStartedAt || !run.updatedAt) {
    return 0;
  }

  const startedAt = Date.parse(run.runStartedAt);
  const updatedAt = Date.parse(run.updatedAt);

  if (!Number.isFinite(startedAt) || !Number.isFinite(updatedAt) || updatedAt < startedAt) {
    return 0;
  }

  return Math.round((updatedAt - startedAt) / 1000);
}

function metric(
  target: GitHubActionsTarget,
  key: string,
  value: number | undefined,
  status: StatusLevel,
  metadata: Record<string, unknown>,
  collectedAt: string,
): CollectorMetric {
  return {
    projectSlug: target.projectSlug,
    provider: 'github',
    metricKey: key,
    metricValue: value,
    status,
    metadata: {
      repository: repositoryName(target),
      aggregateOnly: true,
      ...metadata,
    },
    collectedAt,
  };
}

function targetResources(collection: TargetCollection): CollectorResource[] {
  const workflows = new Map<number, GitHubWorkflowRun>();

  for (const run of collection.runs) {
    if (!workflows.has(run.workflowId)) {
      workflows.set(run.workflowId, run);
    }
  }

  return [
    {
      projectSlug: collection.target.projectSlug,
      provider: 'github',
      resourceType: 'repository',
      externalId: repositoryName(collection.target),
      displayName: repositoryName(collection.target),
      metadata: {
        aggregateOnly: true,
      },
    },
    ...Array.from(workflows.values()).map<CollectorResource>((run) => ({
      projectSlug: collection.target.projectSlug,
      provider: 'github',
      resourceType: 'workflow',
      externalId: `${repositoryName(collection.target)}:${run.workflowId}`,
      displayName: run.workflowName,
      metadata: {
        workflowId: run.workflowId,
        latestStatus: run.status,
        latestConclusion: run.conclusion,
        latestBranch: run.branch,
        latestEvent: run.event,
        latestRunStartedAt: run.runStartedAt,
        aggregateOnly: true,
      },
    })),
  ];
}

/** A pull request's run tests a proposal, even when its branch shares a production branch's name. */
function isPullRequestRun(run: GitHubWorkflowRun): boolean {
  return run.event.startsWith('pull_request');
}

/**
 * Recent runs of the deploy workflow that could have reached production. A workflow with no
 * recent run on the default branch, such as one triggered by tags, falls back to its runs anywhere:
 * an old manual start from that branch must not hide the releases since.
 */
async function listDeployRuns(
  target: GitHubActionsTarget & { deployWorkflow: string },
  defaultBranch: string,
  options: GitHubActionsOptions,
): Promise<GitHubWorkflowRun[] | null> {
  const input = { owner: target.owner, repo: target.repo, workflow: target.deployWorkflow, limit: deployRunLimit };
  const listed = await options.client.listWorkflowRunsForWorkflow({ ...input, branch: target.deployBranch ?? defaultBranch });
  const onBranch = listed && listed.filter((run) => !isPullRequestRun(run));

  if (!onBranch || target.deployBranch || onBranch.some((run) => (run.runStartedAt ?? '') >= lookbackStart(options))) {
    return onBranch;
  }

  const anywhere = await options.client.listWorkflowRunsForWorkflow(input);

  return anywhere && anywhere.filter((run) => !isPullRequestRun(run));
}

/** Each workflow's latest result that is a failure, so one workflow's success cannot hide another's. */
function failingRuns(runs: GitHubWorkflowRun[]): GitHubWorkflowRun[] {
  const byWorkflow = new Map<number, GitHubWorkflowRun[]>();

  for (const run of runs) {
    byWorkflow.set(run.workflowId, [...(byWorkflow.get(run.workflowId) ?? []), run]);
  }

  return Array.from(byWorkflow.values())
    .map(latestRunWithResult)
    .filter((run): run is GitHubWorkflowRun => run !== undefined && isFailedRun(run));
}

function targetMetrics(collection: TargetCollection, since: string, collectedAt: string): CollectorMetric[] {
  const runs = collection.runs;
  const failing = failingRuns(collection.statusRuns);
  const latestRun = failing[0] ?? latestRunWithResult(collection.statusRuns);
  const failedRuns = runs.filter(isFailedRun);
  const scheduledRuns = runs.filter((run) => run.event === 'schedule');
  const failedScheduledRuns = scheduledRuns.filter(isFailedRun);
  const totalDurationSeconds = runs.reduce((total, run) => total + durationSeconds(run), 0);
  // A failing workflow needs attention but is not an outage; only a failed deploy reports "failed".
  const failureStatus: StatusLevel = failing.length > 0 ? 'warning' : 'healthy';
  const latestStatus = failing.length > 0 ? 'warning' : conclusionStatus(latestRun);
  const scheduledStatus: StatusLevel = failing.some((run) => run.event === 'schedule') ? 'warning' : 'healthy';

  return [
    metric(collection.target, 'github_actions_recent_run_count', runs.length, 'healthy', { since }, collectedAt),
    metric(collection.target, 'github_actions_recent_failure_count', failedRuns.length, failureStatus, { since }, collectedAt),
    metric(collection.target, 'github_actions_recent_duration_seconds', totalDurationSeconds, 'healthy', { since }, collectedAt),
    metric(
      collection.target,
      'github_actions_latest_run_status',
      latestRun ? 1 : undefined,
      latestStatus,
      {
        workflowId: latestRun?.workflowId,
        workflowName: latestRun?.workflowName,
        status: latestRun?.status,
        conclusion: latestRun?.conclusion,
        branch: latestRun?.branch,
        event: latestRun?.event,
        runStartedAt: latestRun?.runStartedAt,
        updatedAt: latestRun?.updatedAt,
      },
      collectedAt,
    ),
    metric(collection.target, 'github_actions_scheduled_run_count', scheduledRuns.length, scheduledStatus, { since }, collectedAt),
    metric(
      collection.target,
      'github_actions_scheduled_failure_count',
      failedScheduledRuns.length,
      scheduledStatus,
      { since },
      collectedAt,
    ),
    ...deployMetrics(collection, collectedAt),
  ];
}

/**
 * Runtime minutes per day, for the days the listed runs cover completely: the lookback starts
 * partway through its first day, and a listing cut off at GitHub's maximum does so at its oldest
 * run. Each attempt counts on the day it ran, so re-running a workflow leaves earlier days alone.
 */
async function dailyRuntimeMetrics(
  target: GitHubActionsTarget,
  listedRuns: GitHubWorkflowRun[],
  ownRuns: GitHubWorkflowRun[],
  since: string,
  options: GitHubActionsOptions,
): Promise<CollectorDailyMetric[]> {
  const now = options.now ?? new Date();
  const startDay = (run: Pick<GitHubWorkflowRun, 'runStartedAt'>) => run.runStartedAt?.slice(0, 10) ?? '';
  const oldestListed = listedRuns[listedRuns.length - 1];
  // A full listing holds slightly fewer runs when new ones arrive while it is being read.
  const partialDay = listedRuns.length > MAX_LISTED_RUNS - 100 ? startDay(oldestListed) : since.slice(0, 10);
  // Runs created before the lookback count too when they were re-run during it.
  const olderRuns = await options.client.listWorkflowRuns({
    owner: target.owner,
    repo: target.repo,
    since: new Date(Date.parse(since) - RERUN_WINDOW_MS).toISOString(),
    until: new Date(Date.parse(since) - 1000).toISOString(),
  });
  const runs = [...ownRuns, ...olderRuns.filter((run) => run.event !== 'dynamic' && run.attempt > 1 && startDay(run) > partialDay)];
  const attempts = [...runs];
  const metrics: CollectorDailyMetric[] = [];

  // One at a time, since GitHub limits concurrent requests.
  for (const run of runs) {
    for (let attempt = 1; attempt < run.attempt; attempt += 1) {
      attempts.push(await options.client.getWorkflowRunAttempt({ owner: target.owner, repo: target.repo, runId: run.id, attempt }));
    }
  }

  for (let time = Date.parse(`${partialDay}T00:00:00Z`) + 86_400_000; time <= now.getTime(); time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    const seconds = attempts.filter((run) => startDay(run) === day).reduce((total, run) => total + durationSeconds(run), 0);

    metrics.push({ projectSlug: target.projectSlug, provider: 'github', metricKey: 'github_actions_minutes', day, value: seconds / 60 });
  }

  return metrics;
}

// Projects deployed by a GitHub Actions workflow (e.g. GitHub Pages) report the latest run
// of that workflow as their deploy status, mirroring what Amplify metrics provide for
// Amplify-hosted projects.
function deployMetrics(collection: TargetCollection, collectedAt: string): CollectorMetric[] {
  const workflow = collection.target.deployWorkflow;

  if (!workflow || collection.deployRuns === undefined) {
    return [];
  }

  if (collection.deployRuns === null) {
    return [metric(collection.target, 'github_actions_deploy_status', 0, 'failed', { deployWorkflow: workflow }, collectedAt)];
  }

  const latestRun = latestRunWithResult(collection.deployRuns);

  return [
    metric(
      collection.target,
      'github_actions_deploy_status',
      latestRun ? 1 : undefined,
      conclusionStatus(latestRun),
      {
        deployWorkflow: workflow,
        workflowId: latestRun?.workflowId,
        workflowName: latestRun?.workflowName,
        status: latestRun?.status,
        conclusion: latestRun?.conclusion,
        branch: latestRun?.branch,
        event: latestRun?.event,
        runStartedAt: latestRun?.runStartedAt,
        updatedAt: latestRun?.updatedAt,
      },
      collectedAt,
    ),
  ];
}

export async function collectGitHubActionsUsage(
  targets: GitHubActionsTarget[],
  options: GitHubActionsOptions,
): Promise<CollectorAdapterResult> {
  const startedAt = new Date().toISOString();
  const collectedAt = new Date().toISOString();
  const since = lookbackStart(options);
  const limit = runLimit(options);
  const resources: CollectorResource[] = [];
  const metrics: CollectorMetric[] = [];
  const dailyMetrics: CollectorDailyMetric[] = [];
  const errors: CollectorAdapterResult['errors'] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        // GitHub-managed "dynamic" runs (Dependabot updates, CodeQL default setup) are not the
        // repository's own workflows; their failures surface as GitHub alerts, not CI health.
        const [defaultBranch, listedRuns] = await Promise.all([
          options.client.getDefaultBranch({ owner: target.owner, repo: target.repo }),
          options.client.listWorkflowRuns({ owner: target.owner, repo: target.repo, since }),
        ]);
        const ownRuns = listedRuns.filter((run) => run.event !== 'dynamic');
        const runs = ownRuns.slice(0, limit);
        const statusRuns = ownRuns.filter((run) => run.branch === defaultBranch && !isPullRequestRun(run));

        let deployRuns: GitHubWorkflowRun[] | null | undefined;
        if (target.deployWorkflow) {
          try {
            deployRuns = await listDeployRuns({ ...target, deployWorkflow: target.deployWorkflow }, defaultBranch, options);
            if (deployRuns === null) {
              errors.push({
                projectSlug: target.projectSlug,
                message: `Deploy workflow "${target.deployWorkflow}" not found in ${repositoryName(target)}.`,
              });
            }
          } catch (deployError) {
            // Left undefined: a failed request says nothing about the deployment itself.
            errors.push({
              projectSlug: target.projectSlug,
              message: getErrorMessage(deployError, `Deploy workflow "${target.deployWorkflow}" collection failed`),
            });
          }
        }

        const collection = { target, runs, statusRuns, deployRuns };

        resources.push(...targetResources(collection));
        metrics.push(...targetMetrics(collection, since, collectedAt));

        // Only the minutes chart needs the re-runs, so losing them must not cost the current figures.
        try {
          dailyMetrics.push(...(await dailyRuntimeMetrics(target, listedRuns, ownRuns, since, options)));
        } catch (error) {
          errors.push({
            projectSlug: target.projectSlug,
            message: `GitHub Actions minutes: ${getErrorMessage(error, 'collection failed')}`,
          });
        }
      } catch (error) {
        const message = getErrorMessage(error, 'GitHub Actions collection failed');

        metrics.push(
          metric(
            target,
            'github_actions_repository_available',
            0,
            'failed',
            {
              owner: target.owner,
              repo: target.repo,
            },
            collectedAt,
          ),
        );
        errors.push({
          projectSlug: target.projectSlug,
          message,
        });
      }
    }),
  );

  const status = deriveResultStatus(metrics, errors);
  const failedTargets = metrics.filter((item) => item.metricKey === 'github_actions_repository_available').length;

  return {
    provider: 'github',
    status,
    startedAt,
    finishedAt: new Date().toISOString(),
    summary:
      targets.length === 0
        ? 'No GitHub Actions targets configured.'
        : `${targets.length - failedTargets}/${targets.length} GitHub Actions repositories collected.`,
    resources,
    metrics,
    costs: [],
    healthChecks: [],
    dailyMetrics,
    errors,
  };
}

export function createGitHubActionsAdapter(targets: GitHubActionsTarget[], options: GitHubActionsOptions): ProviderAdapter {
  return {
    provider: 'github',
    collect: () => collectGitHubActionsUsage(targets, options),
  };
}
