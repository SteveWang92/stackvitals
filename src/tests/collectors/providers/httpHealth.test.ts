import { describe, expect, it, vi } from 'vitest';
import { collectHttpHealth } from '../../../collectors/providers/httpHealth';

function response(status: number): Response {
  return new Response('', { status });
}

describe('collectHttpHealth', () => {
  it('marks 2xx responses as successful health checks', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(200));

    const result = await collectHttpHealth([{ projectSlug: 'acme_site', url: 'https://example.test' }], { fetch: fetchMock });

    expect(result.status).toBe('success');
    expect(result.healthChecks[0]).toMatchObject({
      projectSlug: 'acme_site',
      url: 'https://example.test',
      status: 'healthy',
      httpStatus: 200,
    });
    expect(result.errors).toHaveLength(0);
  });

  it('marks 4xx responses as partial warning signals', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(404));

    const result = await collectHttpHealth([{ projectSlug: 'todo_app', url: 'https://example.test/missing' }], { fetch: fetchMock });

    expect(result.status).toBe('partial_success');
    expect(result.healthChecks[0]).toMatchObject({
      status: 'warning',
      httpStatus: 404,
    });
    expect(result.summary).toBe('0/1 HTTP health checks passed.');
  });

  it('isolates failed requests into errors without throwing', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND offline.example') }));

    const result = await collectHttpHealth([{ projectSlug: 'recipe_box', url: 'https://offline.example' }], { fetch: fetchMock });

    expect(result.status).toBe('failed');
    expect(result.healthChecks[0]).toMatchObject({
      status: 'failed',
      httpStatus: null,
      errorMessage: 'fetch failed: getaddrinfo ENOTFOUND offline.example',
    });
    expect(result.errors).toEqual([
      {
        projectSlug: 'recipe_box',
        message: 'fetch failed: getaddrinfo ENOTFOUND offline.example',
      },
    ]);
  });

  it('returns partial success when only some targets fail', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(response(200)).mockRejectedValueOnce(new Error('connection refused'));

    const result = await collectHttpHealth(
      [
        { projectSlug: 'acme_site', url: 'https://healthy.example' },
        { projectSlug: 'todo_app', url: 'https://failed.example' },
      ],
      { fetch: fetchMock },
    );

    expect(result.status).toBe('partial_success');
    expect(result.healthChecks.map((check) => check.status)).toEqual(['healthy', 'failed']);
  });

  it('skips cleanly when there are no configured targets', async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const result = await collectHttpHealth([], { fetch: fetchMock });

    expect(result.status).toBe('skipped');
    expect(result.summary).toBe('No HTTP health targets configured.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the WAF bypass header only to projects that ask for it, and never to another site', async () => {
    const redirects: Record<string, string> = {
      'https://example.test/': 'https://www.example.test/home',
      'https://www.example.test/home': 'https://login.other.test/',
    };
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const location = redirects[String(url)];

      return location ? new Response('', { status: 302, headers: { location } }) : response(200);
    });

    const result = await collectHttpHealth(
      [
        { projectSlug: 'acme_site', url: 'https://example.test/', sendBypassHeader: true },
        { projectSlug: 'todo_app', url: 'https://todo.test/' },
      ],
      { fetch: fetchMock, bypassHeaderName: 'X-Health-Check-Token', bypassHeaderValue: 'bypass' },
    );
    const sent = fetchMock.mock.calls.map(([url, init]) => [String(url), new Headers(init?.headers).get('X-Health-Check-Token')]);

    expect(Object.fromEntries(sent)).toEqual({
      'https://example.test/': 'bypass',
      'https://www.example.test/home': 'bypass',
      'https://login.other.test/': null,
      'https://todo.test/': null,
    });
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('User-Agent')).toContain('Mozilla/5.0');
    expect(result.healthChecks.map((check) => check.status)).toEqual(['healthy', 'healthy']);
  });

  it('can accept a deployment-origin redirect without following it', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(301));

    const result = await collectHttpHealth([{ projectSlug: 'docs', url: 'https://owner.github.io/docs/', followRedirects: false }], {
      fetch: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith('https://owner.github.io/docs/', expect.objectContaining({ redirect: 'manual' }));
    expect(result.status).toBe('success');
    expect(result.healthChecks[0]).toMatchObject({ status: 'healthy', httpStatus: 301 });
  });
});
