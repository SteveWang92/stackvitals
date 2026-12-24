-- One value per day for the figures the dashboard charts by day, week, month and year. Unlike the
-- snapshot tables these rows are never pruned, so a yearly chart outlives snapshot retention.
create table public.daily_metrics (
  day date not null,
  provider_id uuid not null references public.providers(id) on delete restrict,
  project_id uuid references public.projects(id) on delete restrict,
  metric_key text not null,
  value numeric not null,
  constraint daily_metrics_key unique nulls not distinct (day, provider_id, project_id, metric_key)
);

alter table public.daily_metrics enable row level security;

create policy "dashboard users can read daily metrics"
on public.daily_metrics
for select
to authenticated
using (public.is_dashboard_user());

-- Uptime is counted here rather than written by the collector, because several runs on one day
-- have to add up. A slow or 4xx response still answered, so only 'failed' counts against uptime.
create function public.count_daily_uptime()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.daily_metrics (day, provider_id, project_id, metric_key, value)
  select (new.checked_at at time zone 'utc')::date, providers.id, new.project_id, counted.metric_key, counted.value
  from public.providers
  cross join (
    values ('http_checks', 1), ('http_checks_passed', case when new.status = 'failed' then 0 else 1 end)
  ) as counted (metric_key, value)
  where providers.key = 'http'
  on conflict on constraint daily_metrics_key do update set value = daily_metrics.value + excluded.value;

  return null;
end;
$$;

create trigger health_checks_count_daily_uptime
after insert on public.health_checks
for each row execute function public.count_daily_uptime();

-- Start from the checks retention still holds.
insert into public.daily_metrics (day, provider_id, project_id, metric_key, value)
select (checks.checked_at at time zone 'utc')::date, providers.id, checks.project_id, counted.metric_key, sum(counted.value)
from public.health_checks as checks
cross join lateral (
  values ('http_checks', 1), ('http_checks_passed', case when checks.status = 'failed' then 0 else 1 end)
) as counted (metric_key, value)
join public.providers on providers.key = 'http'
group by 1, 2, 3, 4;

-- Each day counted into its day, ISO week, month and year. The windows match PERIOD_WINDOWS in
-- src/lib/periods.ts, and keep the read a fixed size however many years of days accumulate.
create view public.metric_periods
with (security_invoker = true)
as
select
  windows.period,
  date_trunc(windows.period, metrics.day::timestamp)::date as period_start,
  metrics.metric_key,
  providers.key as provider,
  metrics.project_id,
  sum(metrics.value) as value,
  count(*)::integer as days
from public.daily_metrics as metrics
join public.providers on providers.id = metrics.provider_id
join (
  select 'day' as period, today - 29 as since from (select (now() at time zone 'utc')::date as today) as clock
  union all
  select 'week', (date_trunc('week', now() at time zone 'utc') - interval '25 weeks')::date
  union all
  select 'month', (date_trunc('month', now() at time zone 'utc') - interval '11 months')::date
  union all
  select 'year', '-infinity'::date
) as windows on metrics.day >= windows.since
group by 1, 2, 3, 4, 5;

grant select on public.daily_metrics, public.metric_periods to authenticated;
grant select, insert, update, delete on public.daily_metrics to service_role;
