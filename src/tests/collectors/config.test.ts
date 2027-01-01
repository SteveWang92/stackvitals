import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  configuredProjectInventory,
  isAwsCostExplorerEnabled,
  readCollectorConfig,
  resolveEnvPlaceholders,
  type CollectorConfig,
} from '../../collectors/config';

describe('resolveEnvPlaceholders', () => {
  it('resolves placeholders in nested string values and leaves other types untouched', () => {
    const config = {
      projects: [
        {
          slug: 'todo_app',
          name: 'Todo App',
          resources: {
            supabaseUrl: '${MY_APP_SUPABASE_URL}',
            supabaseServiceRoleKey: '${MY_APP_SUPABASE_SERVICE_ROLE_KEY}',
            githubActionsEnabled: false,
          },
        },
      ],
      githubActions: { runLimit: 50 },
    };

    const resolved = resolveEnvPlaceholders(config, {
      MY_APP_SUPABASE_URL: 'https://example.supabase.co',
      MY_APP_SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    });

    expect(resolved.projects[0].resources.supabaseUrl).toBe('https://example.supabase.co');
    expect(resolved.projects[0].resources.supabaseServiceRoleKey).toBe('service-role-key');
    expect(resolved.projects[0].resources.githubActionsEnabled).toBe(false);
    expect(resolved.githubActions.runLimit).toBe(50);
  });

  it('resolves placeholders embedded inside longer strings', () => {
    const resolved = resolveEnvPlaceholders({ url: 'https://${APP_HOST}/rest/v1' }, { APP_HOST: 'example.com' });

    expect(resolved.url).toBe('https://example.com/rest/v1');
  });

  it('treats $$ as an escaped literal dollar sign', () => {
    const resolved = resolveEnvPlaceholders({ note: 'costs $$5, key $${NOT_A_VAR}' }, {});

    expect(resolved.note).toBe('costs $5, key ${NOT_A_VAR}');
  });

  it('resolves empty-string variables instead of failing', () => {
    const resolved = resolveEnvPlaceholders({ supabaseUrl: '${MY_APP_SUPABASE_URL}' }, { MY_APP_SUPABASE_URL: '' });

    expect(resolved.supabaseUrl).toBe('');
  });

  it('fails fast naming the missing variable and the config path', () => {
    const config = {
      projects: [{ slug: 'todo_app', resources: { supabaseUrl: '${MISSING_VAR}' } }],
    };

    expect(() => resolveEnvPlaceholders(config, {}, 'projects.config.json')).toThrowError(
      'Missing environment variable "MISSING_VAR" referenced by ${MISSING_VAR} at projects.config.json.projects[0].resources.supabaseUrl.',
    );
  });
});

describe('isAwsCostExplorerEnabled', () => {
  const config = { projects: [] } satisfies CollectorConfig;

  it('preserves Cost Explorer collection for existing configs', () => {
    expect(isAwsCostExplorerEnabled(config)).toBe(true);
  });

  it('allows least-privilege AWS backends to disable Cost Explorer', () => {
    expect(isAwsCostExplorerEnabled({ ...config, aws: { costExplorerEnabled: false } })).toBe(false);
  });
});

describe('configuredProjectInventory', () => {
  it('derives only the providers each configured project still owns', () => {
    const inventory = configuredProjectInventory({
      projects: [
        {
          slug: 'shared_bill',
          name: 'Shared Bill',
          publicUrl: 'https://share.example',
          resources: {
            cognitoUserPoolId: 'pool-id',
            dynamoDbTables: ['table-name'],
            githubRepository: 'owner/shared-bill',
          },
        },
        {
          slug: 'docs',
          name: 'Docs',
          resources: {
            healthCheckUrl: 'https://owner.github.io/docs/',
            githubRepository: 'owner/docs',
            githubDeployWorkflow: 'deploy.yml',
          },
        },
        { slug: 'server', name: 'Server', resources: { lightsailInstances: ['server'] } },
      ],
      domains: [{ provider: 'cloudflare', projectSlug: 'docs', domains: ['docs.example'] }],
    });

    expect(inventory).toEqual([
      {
        slug: 'shared_bill',
        name: 'Shared Bill',
        publicUrl: 'https://share.example',
        providers: ['aws', 'github', 'http'],
      },
      {
        slug: 'docs',
        name: 'Docs',
        publicUrl: null,
        providers: ['cloudflare', 'github', 'http'],
      },
      { slug: 'server', name: 'Server', publicUrl: null, providers: ['aws'] },
    ]);
  });
});

describe('readCollectorConfig', () => {
  it('resolves project details in the inventory but keeps providers whose secret is blank', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'stackvitals-config-'));
    const path = join(directory, 'config.json');

    try {
      const project = {
        slug: 'app',
        name: 'App',
        publicUrl: '${APP_URL}',
        resources: {
          supabaseProjectRef: 'ref',
          supabaseAggregateRpcName: 'collect',
          supabaseUrl: 'https://ref.example',
          supabaseServiceRoleKey: '${APP_KEY}',
        },
      };
      await writeFile(path, JSON.stringify({ projects: [project] }));

      const { inventory } = await readCollectorConfig(path, { APP_URL: 'https://app.example', APP_KEY: '' });

      expect(inventory).toEqual([{ slug: 'app', name: 'App', publicUrl: 'https://app.example', providers: ['http', 'supabase'] }]);
    } finally {
      await rm(directory, { recursive: true });
    }
  });
});
