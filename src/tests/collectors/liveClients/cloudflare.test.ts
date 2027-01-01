import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveCloudflareClient, createLiveCloudflarePagesClient } from '../../../collectors/liveClients/cloudflare';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLiveCloudflareClient', () => {
  it('normalizes the registrar API current_registrar field', async () => {
    const response = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ success: true, result }) }) as Response;
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response([{ id: 'zone-id', name: 'example.org', status: 'active', original_registrar: null }]))
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(
        response({
          domain: 'example.org',
          current_registrar: 'Cloudflare, Inc.',
          expires_at: '2027-01-01T00:00:00Z',
          auto_renew: true,
          locked: true,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const inventory = await createLiveCloudflareClient('token', 'account-id').getDomainInventory('example.org');

    expect(inventory.registrarDomain?.registrar).toBe('Cloudflare, Inc.');
  });

  it.each([
    [403, undefined],
    [500, 'Cloudflare API request failed with 500: Authentication error'],
  ])('reads the active zone when the registrar answers %i, and reports only an outage', async (registrarStatus, registrarError) => {
    const response = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body }) as Response;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          response(200, {
            success: true,
            result: [
              { id: 'moved-zone-id', name: 'example.org', status: 'moved' },
              { id: 'zone-id', name: 'example.org', status: 'active' },
            ],
          }),
        )
        .mockResolvedValueOnce(response(200, { success: true, result: [] }))
        .mockResolvedValueOnce(response(registrarStatus, { success: false, errors: [{ message: 'Authentication error' }] })),
    );

    const inventory = await createLiveCloudflareClient('token', 'account-id').getDomainInventory('example.org');

    expect(inventory.zone.id).toBe('zone-id');
    expect(inventory.registrarError).toBe(registrarError);
  });
});

describe('createLiveCloudflarePagesClient', () => {
  it('lists the production deployments that were built', async () => {
    const result = [
      { id: 'skipped', is_skipped: true, latest_stage: { name: 'queued', status: 'skipped' } },
      { id: 'built', is_skipped: false, latest_stage: { name: 'deploy', status: 'success' } },
    ];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, result }) } as Response);
    vi.stubGlobal('fetch', fetchMock);

    const deployments = await createLiveCloudflarePagesClient('token', 'account-id').listProductionDeployments('site');

    expect(deployments.map(({ id }) => id)).toEqual(['built']);

    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('env')).toBe('production');
  });
});
