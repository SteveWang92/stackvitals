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

  it('keeps the zone when the registrar lookup is refused', async () => {
    const response = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body }) as Response;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(response(200, { success: true, result: [{ id: 'zone-id', name: 'example.org', status: 'active' }] }))
        .mockResolvedValueOnce(response(200, { success: true, result: [] }))
        .mockResolvedValueOnce(response(403, { success: false, errors: [{ message: 'Authentication error' }] })),
    );

    const inventory = await createLiveCloudflareClient('token', 'account-id').getDomainInventory('example.org');

    expect(inventory).toMatchObject({ zone: { id: 'zone-id' }, registrarDomain: null });
  });
});

describe('createLiveCloudflarePagesClient', () => {
  it('asks only for production deployments', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, result: [] }) } as Response);
    vi.stubGlobal('fetch', fetchMock);

    await createLiveCloudflarePagesClient('token', 'account-id').getLatestProductionDeployment('site');

    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('env')).toBe('production');
  });
});
