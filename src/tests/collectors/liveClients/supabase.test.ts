import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLiveSupabaseCollectorRunClient,
  createLiveSupabaseConfiguredInventoryClient,
} from '../../../collectors/liveClients/supabase';

function successfulLookupResponse(): Response {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify([{ id: 'provider-id' }]),
  } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLiveSupabaseCollectorRunClient', () => {
  it('uses an opaque Supabase secret key only as the API key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(successfulLookupResponse());
    vi.stubGlobal('fetch', fetchMock);

    const client = createLiveSupabaseCollectorRunClient('https://example.supabase.co', 'sb_secret_test-key');
    await client.getProviderId('aws');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/providers?select=id&key=eq.aws',
      expect.objectContaining({
        headers: {
          apikey: 'sb_secret_test-key',
          'Content-Type': 'application/json',
        },
      }),
    );
  });

  it('retries the named opaque-key clock-skew response once', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ code: 'PGRST303', message: 'JWT issued at future' }),
      } as Response)
      .mockResolvedValueOnce(successfulLookupResponse());
    vi.stubGlobal('fetch', fetchMock);

    const client = createLiveSupabaseCollectorRunClient('https://example.supabase.co', 'sb_secret_test-key');

    await expect(client.getProviderId('aws')).resolves.toBe('provider-id');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('upserts resources with project-aware identity', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, text: async () => '' } as Response);
    vi.stubGlobal('fetch', fetchMock);

    const client = createLiveSupabaseCollectorRunClient('https://example.supabase.co', 'sb_secret_test-key');
    await client.upsertResources([
      {
        project_id: 'project-id',
        provider_id: 'provider-id',
        resource_type: 'app',
        external_id: 'app-id',
        display_name: 'App',
        metadata: {},
        last_seen_at: '2026-08-28T00:00:00.000Z',
      },
    ]);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/resources?on_conflict=project_id,provider_id,resource_type,external_id',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('deactivates omitted projects and removes providers omitted from configured projects', async () => {
    const emptyResponse = { ok: true, status: 204, text: async () => '' } as Response;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(emptyResponse)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([
            { id: 'shared-bill-id', slug: 'shared_bill', is_active: true },
            { id: 'retired-id', slug: 'retired', is_active: true },
          ]),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([
            { id: 'http-id', key: 'http' },
            { id: 'resend-id', key: 'resend' },
            { id: 'supabase-id', key: 'supabase' },
          ]),
      } as Response)
      .mockResolvedValue(emptyResponse);
    vi.stubGlobal('fetch', fetchMock);

    const client = createLiveSupabaseConfiguredInventoryClient('https://example.supabase.co', 'sb_secret_test-key');
    await client.sync([{ slug: 'shared_bill', name: 'Shared Bill', publicUrl: 'https://share.example', providers: ['http'] }], []);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/metric_snapshots?project_id=eq.shared-bill-id&provider_id=in.(resend-id,supabase-id)',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/resources?project_id=eq.shared-bill-id&provider_id=in.(resend-id,supabase-id)',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/projects?id=eq.retired-id',
      expect.objectContaining({ method: 'PATCH' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/metric_snapshots?project_id=eq.retired-id',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/cost_snapshots?project_id=eq.retired-id',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/resources?project_id=eq.retired-id',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/health_checks?project_id=eq.retired-id',
      expect.objectContaining({ method: 'DELETE' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/daily_metrics?project_id=eq.retired-id',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('removes zone and DNS resources of domains no longer configured for their owner', async () => {
    const emptyResponse = { ok: true, status: 204, text: async () => '' } as Response;
    const json = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as Response;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(emptyResponse)
      .mockResolvedValueOnce(json([{ id: 'site-id', slug: 'site', is_active: true }]))
      .mockResolvedValueOnce(json([{ id: 'cloudflare-id', key: 'cloudflare' }]))
      // The configured project has no HTTP provider, so its health checks are cleared first.
      .mockResolvedValueOnce(emptyResponse)
      .mockResolvedValueOnce(
        json([
          { id: 'kept-zone', project_id: 'site-id', resource_type: 'zone', display_name: 'Site.example', metadata: {} },
          {
            id: 'kept-record',
            project_id: 'site-id',
            resource_type: 'dns_record',
            display_name: 'A site.example',
            metadata: { domain: 'site.example' },
          },
          { id: 'shared-zone', project_id: null, resource_type: 'zone', display_name: 'shared.example', metadata: {} },
          { id: 'removed-zone', project_id: 'site-id', resource_type: 'zone', display_name: 'old.example', metadata: {} },
          {
            id: 'removed-record',
            project_id: 'site-id',
            resource_type: 'dns_record',
            display_name: 'MX old.example',
            metadata: { domain: 'old.example' },
          },
          { id: 'moved-zone', project_id: null, resource_type: 'zone', display_name: 'site.example', metadata: {} },
        ]),
      )
      .mockResolvedValue(emptyResponse);
    vi.stubGlobal('fetch', fetchMock);

    const client = createLiveSupabaseConfiguredInventoryClient('https://example.supabase.co', 'test-key');
    await client.sync(
      [{ slug: 'site', name: 'Site', publicUrl: null, providers: ['cloudflare'] }],
      [
        { provider: 'cloudflare', projectSlug: 'site', domains: ['site.example'] },
        { provider: 'cloudflare', domains: ['shared.example'] },
        // A hand-edited provider the collector skips does not keep its old rows listed.
        { provider: 'cloudfare' as 'cloudflare', projectSlug: 'site', domains: ['old.example'] },
      ],
    );

    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://example.supabase.co/rest/v1/resources?id=in.(removed-zone,removed-record,moved-zone)',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
