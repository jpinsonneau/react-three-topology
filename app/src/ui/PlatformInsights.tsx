import { Children } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatBytes, formatCompactNumber } from '../models/topology';
import type { Topology } from '../models/topology';

export function MetricCard({ icon: Icon, iconClassName, label, value, detail, active, onClick, title }: {
  icon: LucideIcon; iconClassName: string; label: string; value: ReactNode; detail: ReactNode;
  active?: boolean; onClick: () => void; title: string;
}) {
  return (
    <button className="stat metric-card" type="button" aria-pressed={active} onClick={onClick} title={title}>
      <span className={`stat-icon ${iconClassName}`}><Icon size={19} aria-hidden="true" /></span>
      <span className="stat-content"><span>{label}</span><strong>{value}</strong><small>{detail}</small></span>
    </button>
  );
}

export function MetricCategory({ id, label, collapsed, onToggle, children }: { id: string; label: string; collapsed: boolean; onToggle: () => void; children: ReactNode }) {
  const cards = Children.toArray(children);
  if (cards.length === 0) return null;
  return <section className={`metric-category${collapsed ? ' metric-category-collapsed' : ''}`} aria-labelledby={`metric-category-${id}`}>
    <button className="metric-category-heading" type="button" aria-expanded={!collapsed} onClick={onToggle}>
      <span id={`metric-category-${id}`}>{label}</span>{collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
    </button>
    {!collapsed && <div className="metric-category-cards">{cards}</div>}
  </section>;
}

function InsightSection({ title, children }: { title: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  if (!rows.length) return null;
  return <section className="insight-section"><h3>{title}</h3><div className="health-insight-grid">{rows}</div></section>;
}

export function ClusterHealthInsights({ health }: { health: NonNullable<Topology['health']> }) {
  const hasDetails = health.recentWarnings.length > 0 || health.storage.total > 0 || health.disruptionBudgets.total > 0 || health.scheduling.unschedulableNodes > 0 || health.cronJobs.total > 0 || health.security.serviceAccounts > 0 || health.securityRisks.privilegedPods > 0 || health.efficiency.overProvisionedPods > 0 || health.lifecycle;
  if (!hasDetails) return null;
  return <section className="health-insights" aria-label="Platform insights">
    <div className="health-insight-sections">
      <InsightSection title="Reliability">
        {health.slo && <span><strong>SLOs</strong>{health.slo.healthy}/{health.slo.services} healthy · {health.slo.errorBudgetRemaining?.toFixed(1) ?? '—'}% budget remaining</span>}
        {health.dependencies && <span><strong>Dependencies</strong>{health.dependencies.services} services · {health.dependencies.unhealthy} unhealthy · {health.dependencies.critical} critical</span>}
        {health.disruptionBudgets.total > 0 && <span><strong>Resilience</strong>{health.disruptionBudgets.atRisk} of {health.disruptionBudgets.total} disruption budgets at risk</span>}
        {health.changes && <span><strong>Recent changes</strong>{health.changes.recentDeployments} deployments · {health.changes.scalingEvents} scaling events</span>}
      </InsightSection>
      <InsightSection title="Capacity & efficiency">
        <span><strong>Scheduling</strong>{health.scheduling.unschedulableNodes} unschedulable nodes · {health.scheduling.zones} zones · {health.scheduling.regions} regions</span>
        {health.storage.total > 0 && <span><strong>Storage</strong>{health.storage.bound} bound · {health.storage.pending} pending · {health.storage.failed} failed</span>}
        {health.storageDetails && <span><strong>Storage usage</strong>{health.storageDetails.usedBytes == null || health.storageDetails.capacityBytes == null ? 'Unavailable' : `${formatBytes(health.storageDetails.usedBytes)} / ${formatBytes(health.storageDetails.capacityBytes)}`} · backup {health.storageDetails.backupAgeHours ?? '—'}h old</span>}
        {health.cost && <span><strong>Cost efficiency</strong>{health.cost.hourlyTotal == null ? 'Unavailable' : `$${health.cost.hourlyTotal.toFixed(2)}/h`} · {health.cost.idleWorkloads} idle workloads</span>}
        {health.efficiency.overProvisionedPods > 0 && <span><strong>Efficiency</strong>{health.efficiency.overProvisionedPods} running pods have no resource requests</span>}
      </InsightSection>
      <InsightSection title="Security & compliance">
        {health.policies.total > 0 && <span><strong>Network policies</strong>{health.policies.protectedNamespaces}/{health.policies.namespaces} namespaces covered · {health.policies.defaultDenyNamespaces ?? 0} default-deny · {health.policies.unusedPolicies ?? 0} unused</span>}
        {health.security.serviceAccounts > 0 && <span><strong>RBAC</strong>{health.security.roleBindings} namespaced bindings · {health.security.clusterRoleBindings} cluster bindings</span>}
        {(health.securityRisks.privilegedPods > 0 || health.securityRisks.hostNetworkPods > 0 || health.securityRisks.rootContainers > 0) && <span><strong>Security risks</strong>{health.securityRisks.privilegedPods} privileged · {health.securityRisks.hostNetworkPods} host-network · {health.securityRisks.rootContainers} root containers</span>}
        {health.vulnerabilities && <span><strong>Image posture</strong>{health.vulnerabilities.critical} critical · {health.vulnerabilities.high} high · {health.vulnerabilities.imagesScanned} scanned</span>}
      </InsightSection>
      <InsightSection title="Platform">
        {health.lifecycle && <span><strong>Cluster lifecycle</strong>{health.lifecycle.kubernetesVersion ?? 'Version unavailable'}</span>}
        {health.cronJobs.total > 0 && <span><strong>CronJobs</strong>{health.cronJobs.total} configured · {health.cronJobs.missedOrFailed} failed</span>}
        {health.fleet && <span><strong>Fleet</strong>{health.fleet.clusters} clusters · {health.fleet.versionDrift} version drift · {health.fleet.policyDrift} policy drift</span>}
        {health.routes.total > 0 && <span><strong>Routes</strong>{health.routes.admitted} admitted · {health.routes.tls} TLS protected · {health.routes.rejected} rejected</span>}
      </InsightSection>
      <InsightSection title="Observability">
        {health.traces && <span><strong>Tracing</strong>{health.traces.services} services · {formatCompactNumber(health.traces.spansPerSecond ?? 0)} spans/s · {health.traces.slowSpans} slow</span>}
        {health.freshness && <span><strong>Data freshness</strong>{Object.entries(health.freshness).filter(([, value]) => value).map(([source, value]) => `${source} ${Math.max(0, Math.round((Date.now() - new Date(value as string).getTime()) / 1000))}s`).join(' · ')}</span>}
      </InsightSection>
    </div>
    {health.recentWarnings.length > 0 && <ul className="health-warning-list">{health.recentWarnings.slice(-5).reverse().map((warning, index) => <li key={`${warning.name ?? 'event'}-${index}`}><TriangleAlert size={13} /><span><strong>{warning.reason ?? 'Warning'}</strong>{warning.message ?? 'Kubernetes warning event'}<small>{warning.namespace ? `${warning.namespace}/` : ''}{warning.name ?? ''}{warning.lastTimestamp ? ` · ${new Date(warning.lastTimestamp).toLocaleString()}` : ''}</small></span></li>)}</ul>}
  </section>;
}

export function OperationsInsights({ health, onSelect, onHover }: { health: NonNullable<Topology['health']>; onSelect: (id: string) => void; onHover: (id: string, over: boolean) => void }) {
  const row = (id: string, content: ReactNode, warning = false, key = id) => <button key={`${key}-${warning ? 'warning' : 'item'}`} type="button" className={`operation-row${warning ? ' operation-warning' : ''}`} onClick={() => onSelect(id)} onPointerEnter={() => onHover(id, true)} onPointerLeave={() => onHover(id, false)} onFocus={() => onHover(id, true)} onBlur={() => onHover(id, false)}>{content}</button>;
  return <section className="operations-insights" aria-label="Operations details">
    <section><h3>Workloads needing attention</h3>
      {health.workloads.filter(workload => !workload.healthy || (workload.restarts ?? 0) > 0).slice(0, 12).map(workload => row(workload.id, <><strong>{workload.name}</strong><span>{workload.namespace} · {workload.kind}</span><small>{workload.unavailable ?? 0} unavailable · {workload.restarts ?? 0} restarts</small></>))}
      {health.workloads.every(workload => workload.healthy && !(workload.restarts ?? 0)) && <p className="panel-empty">No unhealthy workloads detected.</p>}
    </section>
    <section><h3>Services and dependencies</h3>
      {(health.servicesDetail ?? []).slice(0, 12).map(service => row(service.namespace ?? '', <><strong>{service.name}</strong><span>{service.namespace ?? 'cluster'} · {service.type ?? 'Service'}</span><small>{service.readyEndpoints ?? 0}/{service.desiredEndpoints ?? 0} endpoints{service.route ? ` · ${service.route}` : ''}</small></>, false, `service-${service.namespace ?? 'cluster'}-${service.name}`))}
      {(health.dependencyDetail ?? []).slice(0, 12).map((dependency, index) => row(dependency.source, <><strong>{dependency.source} → {dependency.destination}</strong><span>{dependency.critical ? 'Critical dependency' : 'Dependency'}</span><small>{dependency.healthy === false ? 'Unhealthy' : 'Healthy'}</small></>, dependency.healthy === false, `dependency-${dependency.source}-${dependency.destination}-${index}`))}
    </section>
    <section><h3>Policy coverage</h3>
      {(health.policies.details ?? []).slice(0, 16).map(policy => row(policy.namespace, <><strong>{policy.name}</strong><span>{policy.namespace} · {policy.selectedPods} selected pods</span><small>{policy.defaultDenyIngress ? 'Default-deny ingress' : `${policy.ingressRules} ingress rules`} · {policy.defaultDenyEgress ? 'default-deny egress' : `${policy.egressRules} egress rules`}</small></>, false, `policy-${policy.namespace}-${policy.name}`))}
    </section>
    <section><h3>Recent incidents</h3>
      {health.recentWarnings.slice(-12).reverse().map((warning, index) => row(warning.namespace ?? '', <><strong>{warning.reason ?? 'Warning'}</strong><span>{warning.message ?? 'Kubernetes warning event'}</span><small>{warning.namespace ? `${warning.namespace}/` : ''}{warning.name ?? ''}</small></>, true, `warning-${warning.namespace ?? 'cluster'}-${warning.name ?? 'event'}-${index}`))}
      {health.recentWarnings.length === 0 && <p className="panel-empty">No recent warning events.</p>}
    </section>
  </section>;
}

export function operationItemCount(health: NonNullable<Topology['health']>) {
  const workloads = health.workloads.filter(workload => !workload.healthy || (workload.restarts ?? 0) > 0).length;
  return workloads + (health.servicesDetail?.length ?? 0) + (health.dependencyDetail?.length ?? 0) + (health.policies.details?.length ?? 0) + health.recentWarnings.length;
}
