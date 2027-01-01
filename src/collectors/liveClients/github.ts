import { MAX_LISTED_RUNS, type GitHubActionsClient, type GitHubWorkflowRun } from '../providers/githubActions';

const PAGE_SIZE = 100;

interface GitHubWorkflowRunResponseItem {
  id?: number;
  workflow_id?: number;
  name?: string | null;
  display_title?: string | null;
  status?: string | null;
  conclusion?: string | null;
  event?: string | null;
  head_branch?: string | null;
  run_attempt?: number;
  run_started_at?: string | null;
  updated_at?: string | null;
}

interface GitHubWorkflowRunsResponse {
  workflow_runs?: GitHubWorkflowRunResponseItem[];
}

function requestUrl(path: string, params: Record<string, string | number> = {}): string {
  const url = new URL(`https://api.github.com${path}`);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }

  return url.toString();
}

function normalizeRun(run: GitHubWorkflowRunResponseItem): GitHubWorkflowRun {
  return {
    id: run.id ?? 0,
    workflowId: run.workflow_id ?? 0,
    workflowName: run.name?.trim() || run.display_title?.trim() || 'unknown_workflow',
    status: run.status?.trim() || 'unknown',
    conclusion: run.conclusion?.trim() || null,
    event: run.event?.trim() || 'unknown',
    branch: run.head_branch?.trim() || 'unknown_branch',
    runStartedAt: run.run_started_at ?? null,
    updatedAt: run.updated_at ?? null,
    attempt: run.run_attempt ?? 1,
  };
}

export function createLiveGitHubActionsClient(token: string): GitHubActionsClient {
  async function request<T>(path: string, params?: Record<string, string | number>, allowMissing = false): Promise<T | null> {
    const response = await fetch(requestUrl(path, params), {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'stackvitals',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
    const text = await response.text();

    if (!response.ok) {
      if (allowMissing && response.status === 404) {
        return null;
      }

      const detail = text.trim() ? `: ${text.slice(0, 500)}` : '';
      throw new Error(`GitHub API request failed with ${response.status}${detail}`);
    }

    return JSON.parse(text) as T;
  }

  return {
    getDefaultBranch: async ({ owner, repo }) => {
      const repository = await request<{ default_branch: string }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);

      return repository!.default_branch;
    },
    listWorkflowRuns: async ({ owner, repo, since, until }) => {
      const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs`;
      // By id, since a run created while paging pushes the last one of a page onto the next.
      const items = new Map<number, GitHubWorkflowRunResponseItem>();
      let batch: GitHubWorkflowRunResponseItem[];
      let page = 1;

      do {
        const response = await request<GitHubWorkflowRunsResponse>(path, {
          per_page: PAGE_SIZE,
          page,
          created: until ? `${since}..${until}` : `>=${since}`,
        });

        batch = response?.workflow_runs ?? [];
        batch.forEach((item) => items.set(item.id ?? 0, item));
        page += 1;
      } while (batch.length === PAGE_SIZE && (page - 1) * PAGE_SIZE < MAX_LISTED_RUNS);

      return Array.from(items.values()).map(normalizeRun);
    },
    getWorkflowRunAttempt: async ({ owner, repo, runId, attempt }) => {
      const run = await request<GitHubWorkflowRunResponseItem>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs/${runId}/attempts/${attempt}`,
      );

      return normalizeRun(run!);
    },
    listWorkflowRunsForWorkflow: async ({ owner, repo, workflow, branch, limit }) => {
      const response = await request<GitHubWorkflowRunsResponse>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${encodeURIComponent(workflow)}/runs`,
        { per_page: limit, ...(branch ? { branch } : {}) },
        true,
      );

      if (response === null) {
        return null;
      }

      return (response.workflow_runs ?? []).map(normalizeRun);
    },
  };
}
