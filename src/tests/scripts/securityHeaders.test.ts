import { describe, expect, it } from 'vitest';
import { connectSources, securityHeaders } from '../../../scripts/securityHeaders';

const csp = (supabaseUrl: string | undefined) => new Map(securityHeaders(supabaseUrl)).get('Content-Security-Policy');

describe('security headers', () => {
  it('allows a custom-domain or self-hosted Supabase origin, including its realtime socket', () => {
    expect(connectSources('https://db.example.com/')).toEqual([
      "'self'",
      'https://*.supabase.co',
      'wss://*.supabase.co',
      'https://db.example.com',
      'wss://db.example.com',
    ]);
    expect(connectSources('https://abc.supabase.co')).toEqual(["'self'", 'https://*.supabase.co', 'wss://*.supabase.co']);
  });

  it('keeps an http:// self-hosted Supabase reachable instead of upgrading it to https', () => {
    expect(csp('http://192.168.1.10:8000')).toContain('connect-src ' + connectSources('http://192.168.1.10:8000').join(' '));
    expect(csp('http://192.168.1.10:8000')).not.toContain('upgrade-insecure-requests');
    expect(csp('https://db.example.com')).toContain('upgrade-insecure-requests');
  });
});
