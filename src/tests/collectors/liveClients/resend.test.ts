import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveResendClient } from '../../../collectors/liveClients/resend';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createLiveResendClient', () => {
  it('finds a domain beyond the first page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const after = new URL(url).searchParams.get('after');
        const body = after
          ? { data: [{ id: 'second', name: 'mail.example.test', status: 'verified' }], has_more: false }
          : { data: [{ id: 'first', name: 'other.example.test', status: 'verified' }], has_more: true };

        return new Response(JSON.stringify(body));
      }),
    );

    await expect(createLiveResendClient('key').getDomainStatus('mail.example.test')).resolves.toMatchObject({ status: 'verified' });
  });
});
