import { AlertTriangle, ArrowUpRight, LayoutDashboard, RefreshCw, Server } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getOverallStatus } from './lib/status';
import { buildAttentionItems, countStaleProviders } from './lib/attention';
import { buildCostRows } from './lib/costRows';
import { supabase } from './lib/supabase';
import { fetchDashboardData, type DashboardData } from './services/dashboardData';
import type { Period, ProjectSlug } from './types';
import { AppDetail } from './components/AppDetail';
import { AttentionPanel } from './components/AttentionPanel';
import { AuthGate } from './components/AuthGate';
import { CollectorDiagnostics } from './components/CollectorDiagnostics';
import { CostPanel } from './components/CostPanel';
import { DomainsPanel } from './components/DomainsPanel';
import { EmptyState } from './components/EmptyState';
import { GitHubActionsUsagePanel } from './components/GitHubActionsUsagePanel';
import { OpenAiUsagePanel } from './components/OpenAiUsagePanel';
import { PeriodSwitch } from './components/PeriodSwitch';
import { ProjectCard } from './components/ProjectCard';
import { ProviderSettings } from './components/ProviderSettings';
import { SummaryTiles } from './components/SummaryTiles';

const isDemoMode = import.meta.env.VITE_DEMO_MODE === 'true';

type DashboardTab = 'detail' | 'collectors' | 'domains' | 'usage' | 'costs';

const dashboardTabs: Array<{ id: DashboardTab; label: string }> = [
  { id: 'detail', label: 'App Detail' },
  { id: 'collectors', label: 'Collectors' },
  { id: 'domains', label: 'Domains' },
  { id: 'usage', label: 'Usage' },
  { id: 'costs', label: 'Costs' },
];

function DashboardContent({ data }: { data: DashboardData }) {
  const [period, setPeriod] = useState<Period>('month');
  const [selectedSlug, setSelectedSlug] = useState<ProjectSlug | null>(null);
  const [activeTab, setActiveTab] = useState<DashboardTab>('detail');
  const { projects } = data;
  const selectedProject = projects.find((project) => project.slug === selectedSlug) ?? projects[0] ?? null;
  const healthyProjects = projects.filter((project) => getOverallStatus([project.deployStatus, project.uptimeStatus]) === 'healthy').length;
  const attentionItems = buildAttentionItems(projects, data.domains);
  const costRows = buildCostRows(data.costs);
  const monthToDateCost = data.costs.length === 0 ? null : costRows.reduce((total, row) => total + row.amountUsd, 0);

  function showDetail(slug: ProjectSlug) {
    setSelectedSlug(slug);
    setActiveTab('detail');
  }

  return (
    <>
      {projects.length === 0 && (
        <section className="empty-dashboard" aria-label="No dashboard data">
          <EmptyState
            title="No dashboard rows available"
            message="The database is reachable, but it returned no active projects. Seed the hub database or run the collectors before using this view."
          />
        </section>
      )}

      <SummaryTiles
        trackedApps={projects.length}
        healthyProjects={healthyProjects}
        providersNeedingAttention={attentionItems.length}
        monthToDateCost={monthToDateCost}
      />

      <AttentionPanel
        items={attentionItems}
        staleCount={countStaleProviders(projects, data.domains)}
        onSelect={(slug) => (slug === null ? setActiveTab('domains') : showDetail(slug))}
      />

      <section className="project-grid" aria-label="Projects">
        {projects.length === 0 ? (
          <div className="project-grid-empty">
            <EmptyState message="No project cards can be shown until active project rows exist in Supabase." />
          </div>
        ) : (
          projects.map((project) => (
            <ProjectCard
              key={project.slug}
              project={project}
              selected={project.slug === selectedProject?.slug}
              onSelect={() => showDetail(project.slug)}
            />
          ))
        )}
      </section>

      <nav className="dashboard-tabs" aria-label="Dashboard sections">
        {dashboardTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className="dashboard-tab"
            aria-pressed={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div className="dashboard-tab-panel">
        {activeTab === 'detail' &&
          (selectedProject ? (
            <AppDetail project={selectedProject} period={period} onPeriodChange={setPeriod} periodMetrics={data.periodMetrics} />
          ) : (
            <section className="detail-panel" aria-label="App detail">
              <div className="section-heading">
                <Server aria-hidden="true" size={18} />
                <h2>App Detail</h2>
              </div>
              <div className="panel-empty">
                <EmptyState message="Select a project after database rows are available." />
              </div>
            </section>
          ))}

        {activeTab === 'collectors' && (
          <>
            <CollectorDiagnostics collectorRuns={data.collectorRuns} projects={projects} />
            <ProviderSettings projects={projects} />
          </>
        )}

        {activeTab === 'domains' && <DomainsPanel domains={data.domains} />}

        {(activeTab === 'usage' || activeTab === 'costs') && <PeriodSwitch period={period} onChange={setPeriod} />}

        {activeTab === 'usage' && (
          <>
            <OpenAiUsagePanel usage={data.openAiUsage} period={period} periodMetrics={data.periodMetrics} />
            <GitHubActionsUsagePanel usage={data.githubActionsUsage} period={period} periodMetrics={data.periodMetrics} />
          </>
        )}

        {activeTab === 'costs' && (
          <CostPanel
            costRows={costRows}
            monthToDateCost={monthToDateCost}
            lastMonthCostUsd={data.lastMonthCostUsd}
            period={period}
            periodMetrics={data.periodMetrics}
          />
        )}
      </div>
    </>
  );
}

function Dashboard() {
  // Null until the first load succeeds, so missing data never reads as zero apps or zero cost.
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState('');
  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setDataError('');

    try {
      // Outside demo mode AuthGate renders this component only once the client is configured.
      setData(isDemoMode ? (await import('./data/demoDashboardData')).demoDashboardData : await fetchDashboardData(supabase!));
    } catch (error: unknown) {
      setDataError(error instanceof Error ? error.message : 'Dashboard data failed to load.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Load-on-mount: loadDashboardData sets state before its first await. Satisfying the rule
    // means restructuring this component's data loading, which is worth doing on its own.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadDashboardData();
  }, [loadDashboardData]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-heading">
          <div className="app-icon" aria-hidden="true">
            <LayoutDashboard size={24} />
          </div>
          <div>
            <h1>StackVitals{isDemoMode && <span className="demo-badge">Demo</span>}</h1>
            <p className="brand-subtitle">Stack Status Hub</p>
            <p>Uptime, deploys, cost, and usage for your web projects.</p>
          </div>
        </div>
        <div className="topbar-actions">
          {isDemoMode && (
            <a className="site-link" href="https://stackvitals.dev">
              StackVitals home
              <ArrowUpRight aria-hidden="true" size={16} />
            </a>
          )}
          <button className="refresh-button" type="button" disabled={loading} onClick={() => void loadDashboardData()}>
            <RefreshCw aria-hidden="true" size={16} />
            {loading && data ? 'Refreshing' : 'Refresh now'}
          </button>
        </div>
      </header>

      {loading && (
        <div className="state-banner state-banner-loading">
          <RefreshCw aria-hidden="true" size={15} />
          {data ? 'Refreshing dashboard data from Supabase.' : 'Loading latest collector data.'}
        </div>
      )}

      {dataError && (
        <div className="state-banner state-banner-warning">
          <AlertTriangle aria-hidden="true" size={15} />
          Live data unavailable: {dataError}
        </div>
      )}

      {data && <DashboardContent data={data} />}
    </main>
  );
}

export function App() {
  if (isDemoMode) {
    return <Dashboard />;
  }

  return (
    <AuthGate>
      <Dashboard />
    </AuthGate>
  );
}
