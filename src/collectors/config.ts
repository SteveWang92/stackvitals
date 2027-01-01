import { access, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv } from 'vite';
import type { ProjectSlug, ProviderKey } from '../types';

export const EXAMPLE_CONFIG_PATH = 'projects.example.json';

// The dashboard presents this window as recent usage, next to a separate last-month total.
export const MAX_OPENAI_LOOKBACK_DAYS = 31;

export interface ProjectCollectorConfig {
  slug: ProjectSlug;
  name: string;
  publicUrl?: string;
  resources?: {
    amplifyAppId?: string;
    amplifyBranchName?: string;
    supabaseProjectRef?: string;
    supabaseAggregateRpcName?: string;
    // Credentials for the watched app's own Supabase project (aggregate RPC calls only).
    // Use `${ENV_VAR}` placeholders here so the config never holds secret values.
    supabaseUrl?: string;
    supabaseServiceRoleKey?: string;
    supabaseAnonKey?: string;
    // Marks the project that IS this dashboard, so its hub Supabase health is probed.
    hubSupabase?: boolean;
    // Backend built from AWS primitives instead of a managed platform. Collected with
    // metadata reads only (pool, table, and instance status, never records), and the
    // region defaults to AWS_REGION when omitted since a backend often lives in a different
    // region from the Amplify app that fronts it.
    awsBackendRegion?: string;
    cognitoUserPoolId?: string;
    dynamoDbTables?: string[];
    lightsailInstances?: string[];
    resendDomain?: string;
    githubRepository?: string;
    githubActionsEnabled?: boolean;
    // Workflow file name (e.g. "deploy-site.yml") whose latest run is the project's deploy
    // status, for projects deployed via GitHub Actions (e.g. GitHub Pages) instead of
    // Amplify. Requires githubRepository and GitHub Actions collection to be enabled.
    githubDeployWorkflow?: string;
    // Branch whose runs of that workflow are production deploys. Defaults to the
    // repository's default branch.
    githubDeployBranch?: string;
    // Cloudflare Pages project name whose latest production deployment is the project's
    // deploy status. Requires CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
    cloudflarePagesProject?: string;
    healthCheckUrl?: string;
    // Keep a deployment-origin redirect as the health signal instead of following it to a
    // custom domain. This is useful when the custom domain is protected by a WAF.
    healthCheckFollowRedirects?: boolean;
    // Send the HTTP_HEALTH_CHECK_HEADER_NAME/VALUE header with this project's health check.
    healthCheckBypassHeader?: boolean;
  };
}

export interface ConfiguredProjectInventory {
  slug: ProjectSlug;
  name: string;
  publicUrl: string | null;
  providers: ProviderKey[];
}

export interface DomainGroupConfig {
  provider: 'cloudflare';
  // Owning project for the domains. Omit to leave the group unallocated (`project_id` null),
  // for domains shared across several projects — they still appear on the Domains tab but are
  // not attributed to any single project on the Detail tab.
  projectSlug?: ProjectSlug;
  domains: string[];
}

export interface CollectorConfig {
  projects: ProjectCollectorConfig[];
  domains?: DomainGroupConfig[];
  aws?: {
    // Kept enabled by default for compatibility with existing collector configs. Set false
    // when AWS credentials are intentionally scoped only to Amplify or app-backend reads.
    costExplorerEnabled?: boolean;
  };
  openAi?: {
    apiKeyLabels?: Record<string, string>;
    usageLookbackDays?: number;
  };
  githubActions?: {
    usageLookbackDays?: number;
    runLimit?: number;
  };
}

export function isAwsCostExplorerEnabled(config: CollectorConfig): boolean {
  return config.aws?.costExplorerEnabled !== false;
}

// Which providers a project is collected for. The inventory and the runner share these, since a
// provider the inventory leaves out has its stored data deleted.
export function hasAmplifyApp({ resources }: ProjectCollectorConfig): boolean {
  return Boolean(resources?.amplifyAppId && resources.amplifyBranchName);
}

export function hasSupabaseAggregate({ resources }: ProjectCollectorConfig): boolean {
  return Boolean(
    resources?.supabaseProjectRef && resources.supabaseAggregateRpcName && resources.supabaseUrl && resources.supabaseServiceRoleKey,
  );
}

export function isHubSupabaseProject({ resources }: ProjectCollectorConfig): boolean {
  return Boolean(resources?.hubSupabase && resources.supabaseProjectRef);
}

export function hasGitHubActions({ resources }: ProjectCollectorConfig): boolean {
  return Boolean(resources?.githubRepository && resources.githubActionsEnabled !== false);
}

export function hasAwsAppBackend({ resources }: ProjectCollectorConfig): boolean {
  return Boolean(resources?.cognitoUserPoolId || resources?.dynamoDbTables?.length || resources?.lightsailInstances?.length);
}

export function configuredProjectInventory(config: CollectorConfig): ConfiguredProjectInventory[] {
  const cloudflareProjects = new Set((config.domains ?? []).flatMap((group) => (group.projectSlug ? [group.projectSlug] : [])));

  return config.projects.map((project) => {
    const resources = project.resources;
    const providers = new Set<ProviderKey>();

    if (resources?.healthCheckUrl || project.publicUrl) providers.add('http');
    if (hasAmplifyApp(project)) providers.add('amplify');
    if (hasAwsAppBackend(project)) providers.add('aws');
    if (isHubSupabaseProject(project) || hasSupabaseAggregate(project)) providers.add('supabase');
    if (resources?.resendDomain) providers.add('resend');
    if (hasGitHubActions(project)) providers.add('github');
    if (resources?.cloudflarePagesProject || cloudflareProjects.has(project.slug)) providers.add('cloudflare');

    return {
      slug: project.slug,
      name: project.name,
      publicUrl: project.publicUrl ?? null,
      providers: Array.from(providers).sort(),
    };
  });
}

const placeholderPattern = /\$\$|\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

function resolveString(value: string, env: Record<string, string | undefined>, path: string): string {
  return value.replace(placeholderPattern, (match, name: string | undefined) => {
    if (match === '$$') {
      return '$';
    }

    const resolved = env[name!];

    if (resolved === undefined) {
      throw new Error(`Missing environment variable "${name}" referenced by \${${name}} at ${path}.`);
    }

    return resolved;
  });
}

/**
 * Resolves `${ENV_VAR}` placeholders in every string value of a parsed collector config.
 * `$$` escapes a literal `$`. Throws when a referenced variable is not set, naming the
 * variable and the config path so misconfigured secrets fail loudly instead of silently
 * skipping a collector. A field that resolves to a blank string is left out, as if it had not
 * been written: an unset CI secret arrives as an empty variable.
 */
export function resolveEnvPlaceholders<T>(value: T, env: Record<string, string | undefined>, path = 'config'): T {
  if (typeof value === 'string') {
    return resolveString(value, env, path) as T;
  }

  if (Array.isArray(value)) {
    return value.map((item, index) => resolveEnvPlaceholders(item, env, `${path}[${index}]`)) as T;
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, item]) => [key, resolveEnvPlaceholders(item, env, `${path}.${key}`)])
        .filter(([, item]) => item !== ''),
    ) as T;
  }

  return value;
}

/** Fills process.env from the local `.env` files without overriding variables already set. */
export function loadLocalEnv(): void {
  const env = loadEnv(process.env.NODE_ENV ?? 'development', process.cwd(), '');

  for (const [key, value] of Object.entries(env)) {
    process.env[key] ??= value;
  }
}

/** The clients append paths that start with a slash. */
export function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** Where results are written, or undefined without a key, when the run only prints them. */
export function hubCredentials(env: Record<string, string | undefined>): { url: string; secretKey: string } | undefined {
  const url = withoutTrailingSlash(env.VITE_SUPABASE_URL ?? '');
  const secretKey = env.HUB_SUPABASE_SECRET_KEY;

  if (!secretKey) {
    return undefined;
  }

  if (!secretKey.startsWith('sb_secret_')) {
    throw new Error('HUB_SUPABASE_SECRET_KEY must be an sb_secret_ key.');
  }

  if (!url) {
    throw new Error('HUB_SUPABASE_SECRET_KEY is set without VITE_SUPABASE_URL.');
  }

  return { url, secretKey };
}

/** `--config <path>` when given, else `projects.config.json` when present, else the example. */
export async function configPathFromArgs(args: string[]): Promise<string> {
  const explicit = getArgValue(args, '--config');

  if (explicit) {
    return explicit;
  }

  try {
    await access(resolve('projects.config.json'));
    return 'projects.config.json';
  } catch {
    return EXAMPLE_CONFIG_PATH;
  }
}

export function isExampleConfigPath(path: string): boolean {
  return resolve(path) === resolve(EXAMPLE_CONFIG_PATH);
}

/** The config as written, with `${ENV_VAR}` placeholders left unresolved. */
export async function readRawCollectorConfig(path: string): Promise<CollectorConfig> {
  return JSON.parse(await readFile(pathToFileURL(resolve(path)), 'utf8')) as CollectorConfig;
}

/**
 * The inventory's providers are derived from the config as written, before placeholders resolve, so
 * a blank secret only skips its adapter for one run and never deletes that provider's stored data.
 */
export async function readCollectorConfig(
  path: string,
  env: Record<string, string | undefined>,
): Promise<{ config: CollectorConfig; inventory: ConfiguredProjectInventory[] }> {
  const parsed = await readRawCollectorConfig(path);
  const config = resolveEnvPlaceholders(parsed, env, path);
  const openAiLookbackDays = config.openAi?.usageLookbackDays;

  if (openAiLookbackDays !== undefined && openAiLookbackDays > MAX_OPENAI_LOOKBACK_DAYS) {
    throw new Error(`openAi.usageLookbackDays must be at most ${MAX_OPENAI_LOOKBACK_DAYS} in ${path}, got ${openAiLookbackDays}.`);
  }

  // A mistyped slug would attribute the domains to nothing and delete the owner's stored ones.
  for (const { projectSlug } of config.domains ?? []) {
    if (projectSlug && !config.projects.some((project) => project.slug === projectSlug)) {
      throw new Error(`domains.projectSlug "${projectSlug}" in ${path} matches no project.`);
    }
  }

  const inventory = configuredProjectInventory(parsed).map((project, index) => {
    const { slug, name, publicUrl } = config.projects[index];

    return { ...project, slug, name, publicUrl: publicUrl ?? null };
  });

  return { config, inventory };
}

export function getArgValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);

  if (index === -1) {
    return null;
  }

  return args[index + 1] ?? null;
}
