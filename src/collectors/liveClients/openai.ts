import type {
  OpenAiCostBucket,
  OpenAiCostBucketResult,
  OpenAiUsageBucket,
  OpenAiUsageBucketResult,
  OpenAiUsageClient,
} from '../providers/openaiUsage';

interface OpenAiUsageResponseResult {
  api_key_id?: string | null;
  model?: string | null;
  input_tokens?: number;
  output_tokens?: number;
  input_cached_tokens?: number;
  num_model_requests?: number;
}

interface OpenAiUsageResponseBucket {
  start_time?: number;
  end_time?: number;
  results?: OpenAiUsageResponseResult[];
}

interface OpenAiPage<T> {
  data?: T[];
  has_more?: boolean;
  next_page?: string | null;
}

interface OpenAiCostAmount {
  value?: number | string | null;
  currency?: string;
}

interface OpenAiCostResponseResult {
  amount?: OpenAiCostAmount;
  line_item?: string | null;
  project_id?: string | null;
}

interface OpenAiCostResponseBucket {
  start_time?: number;
  end_time?: number;
  results?: OpenAiCostResponseResult[];
}

function requestUrl(path: string, params: Record<string, string | number | string[]>): string {
  const url = new URL(`https://api.openai.com${path}`);

  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        url.searchParams.append(key, item);
      }
    } else {
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

function normalizeUsageResult(result: OpenAiUsageResponseResult): OpenAiUsageBucketResult {
  return {
    apiKeyId: result.api_key_id,
    model: result.model,
    inputTokens: result.input_tokens,
    outputTokens: result.output_tokens,
    cachedInputTokens: result.input_cached_tokens,
    requests: result.num_model_requests,
  };
}

function normalizeCostResult(result: OpenAiCostResponseResult): OpenAiCostBucketResult {
  const amount = result.amount;

  return {
    amountUsd: amount?.currency === 'usd' || amount?.currency === 'USD' ? parseNumericAmount(amount.value) : null,
    lineItem: result.line_item,
    projectId: result.project_id,
  };
}

function parseNumericAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function createLiveOpenAiUsageClient(apiKey: string): OpenAiUsageClient {
  async function request<T>(path: string, params: Record<string, string | number | string[]>): Promise<T> {
    const response = await fetch(requestUrl(path, params), {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const text = await response.text();

    if (!response.ok) {
      const detail = text.trim() ? `: ${text.slice(0, 500)}` : '';
      throw new Error(`OpenAI API request failed with ${response.status}${detail}`);
    }

    return JSON.parse(text) as T;
  }

  /** Follows next_page to the end of the range; `limit` is each endpoint's largest page of daily buckets. */
  async function requestBuckets<T>(path: string, startTime: number, endTime: number, groupBy: string[], limit: number): Promise<T[]> {
    const buckets: T[] = [];
    let page: string | null | undefined;

    do {
      const response = await request<OpenAiPage<T>>(path, {
        start_time: startTime,
        end_time: endTime,
        bucket_width: '1d',
        group_by: groupBy,
        limit,
        ...(page ? { page } : {}),
      });

      buckets.push(...(response.data ?? []));
      page = response.has_more ? response.next_page : null;
    } while (page);

    return buckets;
  }

  return {
    getUsage: async ({ startTime, endTime }) => {
      const buckets = await requestBuckets<OpenAiUsageResponseBucket>(
        '/v1/organization/usage/completions',
        startTime,
        endTime,
        ['api_key_id', 'model'],
        31,
      );

      return buckets.map<OpenAiUsageBucket>((bucket) => ({
        startTime: bucket.start_time ?? startTime,
        endTime: bucket.end_time ?? endTime,
        results: (bucket.results ?? []).map(normalizeUsageResult),
      }));
    },
    getCosts: async ({ startTime, endTime }) => {
      const buckets = await requestBuckets<OpenAiCostResponseBucket>(
        '/v1/organization/costs',
        startTime,
        endTime,
        ['line_item', 'project_id'],
        180,
      );

      return buckets.map<OpenAiCostBucket>((bucket) => ({
        startTime: bucket.start_time ?? startTime,
        endTime: bucket.end_time ?? endTime,
        results: (bucket.results ?? []).map(normalizeCostResult),
      }));
    },
  };
}
