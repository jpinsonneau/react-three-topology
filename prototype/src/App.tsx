import {
  ChevronsUpDown, Cpu,
  Activity, ArrowDownUp, ArrowRight, Box, Boxes, CircleHelp, Clock3, Crosshair, Gauge,
  Check, ChevronDown, ChevronUp, Eye, EyeOff, Layers3, MemoryStick, Network, Pause, PersonStanding, Play, RefreshCw, Search, Server, Settings2, ShieldCheck, Square, TriangleAlert, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Children, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Scene } from './Scene';
import { NodeFloorBrowser } from './NodeFloorBrowser';
import { NodeChildrenBrowser } from './NodeChildrenBrowser';
import type { NodeChildMode } from './NodeChildrenBrowser';
import { GroupBrowser } from './GroupBrowser';
import { buildMap, compactSiteThreshold, scopedNodeFloors } from './map';
import { filterKey, filterLabel, filteredInventory, isInventoryFilter, matchesFilters,
  nodeOption, ownerKindOption, ownerOption, podOption, regionOption, zoneOption } from './filters';
import type { FilterOption } from './filters';
import { TopologySearch } from './TopologySearch';
import type { ChildMode, FloorPage, NamespaceDirection, Route } from './map';
import type { SiteGroup, SiteGrouping } from './site-groups';
import { compareFlows, dnsSeverity, formatBytes, formatCompactNumber, formatCpu, formatMilliseconds, formatPacketsPerSecond, formatRate, summarizeDns, summarizeTls } from './topology';
import type { FlowSide, Layout, Metric, Pod, Topology, TrafficFilter, TrafficFlow, TrafficScope } from './topology';
import { defaultSnapshot, generateMockSnapshot } from './mock-data';
import { endpointColors } from './pod-layout';
import { categoricalColor, ownerPalette, podPalette } from './colors';
import { PagedList, lastPage, pageCount, pageRange } from './paging';
import { ListControls } from './ListControls';
import { filterAndSort } from './list-utils';
import type { ListSort } from './list-utils';
import { childPageSizes, pageSizeControlWidth, resolveSmartPageSize, smartPageSize } from './page-size';
import { kubernetesDataSourceEnabled, loadKubernetesSnapshot, loadObservedSnapshot } from './kubernetes';
import type { KubernetesCapabilities, QueryProgress } from './kubernetes';

const metrics = [
  { id: 'traffic', name: 'Traffic', icon: Activity },
  { id: 'drops', name: 'Drops', icon: TriangleAlert },
  { id: 'latency', name: 'Latency', icon: Gauge },
  { id: 'dns', name: 'DNS', icon: Search },
  { id: 'tls', name: 'TLS', icon: ShieldCheck },
] as const;

function defaultTrafficFilter(metric: Metric): TrafficFilter {
  if (metric === 'drops') return 'top-drops-100';
  if (metric === 'latency') return 'top-latency-100';
  if (metric === 'dns') return 'top-dns-100';
  if (metric === 'tls') return 'all';
  return 'top-100';
}

const layouts = [
  { id: 'nodes', name: 'Nodes', unit: 'node', icon: Server },
  { id: 'namespaces', name: 'Namespaces', unit: 'namespace', icon: Layers3 },
  { id: 'owners', name: 'Owners', unit: 'owner', icon: Boxes },
  { id: 'resources', name: 'Resources', unit: 'pod', icon: Box },
] as const;

const widthKey: Record<Metric, string> = {
  traffic: 'Width shows traffic rate',
  drops: 'Width marks affected flows',
  latency: 'Width shows TCP RTT',
  dns: 'Width shows DNS latency',
  tls: 'Width shows TLS traffic',
};

type Selection = { type: 'flow' | 'owner' | 'namespace' | 'pod' | 'peer'; id: string } | { type: 'route'; route: Route; flow: TrafficFlow } | null;
type PodDirection = 'both' | 'incoming' | 'outgoing';
type OwnerPodPage = { ownerId: string; index: number };
type NamespaceChildPage = { namespace: string; index: number };
type DataSourceKind = 'mock' | 'kubernetes' | 'prometheus' | 'loki' | 'combined';
type SourceSettings = { kubernetes: boolean; prometheus: boolean; loki: boolean };
function dataSourceLabel(source: DataSourceKind) {
  return source === 'kubernetes' ? 'Kubernetes' : source === 'prometheus' ? 'Prometheus' : source === 'loki' ? 'Loki' : source === 'combined' ? 'Prom + Loki' : 'Mock data';
}
function initialQueryProgress(settings: SourceSettings, mode: DataSourceKind = 'kubernetes'): QueryProgress[] {
  if (mode === 'prometheus') return [{ id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'pending' }];
  if (mode === 'loki') return [{ id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'pending' }];
  if (mode === 'combined') return [
    { id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'pending' },
    { id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'pending' },
  ];
  return [
    { id: 'kubernetes-discovery', source: 'kubernetes', label: 'Discover Kubernetes and metrics APIs', status: 'pending' },
    { id: 'kubernetes-inventory', source: 'kubernetes', label: 'Load nodes, namespaces, pods and owners', status: 'pending' },
    { id: 'kubernetes-usage', source: 'kubernetes', label: 'Load CPU and memory usage', status: 'pending' },
    ...(settings.prometheus ? [{ id: 'prometheus-telemetry', source: 'prometheus' as const, label: 'Query Prometheus / NetObserv metrics', status: 'pending' as const }] : []),
    ...(settings.loki ? [{ id: 'loki-telemetry', source: 'loki' as const, label: 'Query Loki / NetObserv records', status: 'pending' as const }] : []),
  ];
}
const podDirections = [
  { id: 'both', name: 'Both directions' },
  { id: 'incoming', name: 'Incoming' },
  { id: 'outgoing', name: 'Outgoing' },
] as const;

const directionLabels = { internal: 'Internal', ingress: 'Ingress', egress: 'Egress' };
const pageSize = 10;
const minFlowRowHeight = 50;
const SnapshotContext = createContext<Topology>(defaultSnapshot);

function peerDetail(peer: ReturnType<Topology['endpoint']>) {
  return peer.kind === 'workload' ? `${peer.namespace} · ${peer.node.name}` : peer.category;
}

function dnsResponseSummary({ errors, nxDomain }: ReturnType<typeof summarizeDns>) {
  return `${errors} ${errors === 1 ? 'error' : 'errors'} · ${nxDomain} NXDOMAIN`;
}


function MetricCard({ icon: Icon, iconClassName, label, value, detail, active, onClick, title }: {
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

function MetricCategory({ id, label, collapsed, onToggle, children }: { id: string; label: string; collapsed: boolean; onToggle: () => void; children: ReactNode }) {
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

function ClusterHealthInsights({ health }: { health: NonNullable<Topology['health']> }) {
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

function OperationsInsights({ health, onSelect, onHover }: { health: NonNullable<Topology['health']>; onSelect: (id: string) => void; onHover: (id: string, over: boolean) => void }) {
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

function operationItemCount(health: NonNullable<Topology['health']>) {
  const workloads = health.workloads.filter(workload => !workload.healthy || (workload.restarts ?? 0) > 0).length;
  return workloads + (health.servicesDetail?.length ?? 0) + (health.dependencyDetail?.length ?? 0) + (health.policies.details?.length ?? 0) + health.recentWarnings.length;
}

function ChildrenModeControls({ options, value, onChange }: {
  options: { id: string; name: string }[]; value: string; onChange: (value: string) => void;
}) {
  return <div className="metric-controls child-mode-controls" role="radiogroup" aria-label="Contents">
    {options.map(option => <button key={option.id} type="button" role="radio" aria-checked={value === option.id}
      aria-pressed={value === option.id} onClick={() => onChange(option.id)}>{option.name}</button>)}
  </div>;
}

function FlowField({ option, onFilter, className = '' }: {
  option: FilterOption; onFilter: (option: FilterOption) => void; className?: string;
}) {
  const label = `Filter by ${filterLabel(option)} ${option.name}`;
  return <button type="button" className={`flow-field ${className}`} title={label} aria-label={label}
    onClick={() => onFilter(option)}>{option.name}</button>;
}

function flowMetricValue(flow: TrafficFlow, metric: Metric) {
  switch (metric) {
    case 'traffic': return formatRate(flow.mbps);
    case 'drops': return formatPacketsPerSecond(flow.drops);
    case 'latency': return flow.rttMs === null ? 'Unavailable' : formatMilliseconds(flow.rttMs);
    case 'dns': {
      const latencyMs = flow.dns?.latencyMs;
      return latencyMs == null ? 'Unavailable' : formatMilliseconds(latencyMs);
    }
    case 'tls': return flow.tls?.packetTypes[0] ?? flow.tls?.versions[0] ?? 'TLS';
  }
}

function FlowRow({ flow, metric, showPods, resources, active, onFilter, onInspect, onHover }: {
  flow: TrafficFlow; metric: Metric; showPods: boolean; resources: boolean; active: boolean;
  onFilter: (option: FilterOption) => void; onInspect: (id: string) => void; onHover?: (id: string, hovered: boolean) => void;
}) {
  const { endpoint, flowDirection, podById, ownerById } = useContext(SnapshotContext);
  function fields(side: FlowSide): { resource: FilterOption; node: FilterOption } {
    const peer = endpoint(flow[side]);
    const podId = flow[`${side}PodId`];
    const pod = (resources || showPods) && podId ? podById.get(podId) : undefined;
    const ip = flow[`${side}Ip`];
    const resource = pod ? podOption(pod) : resources || peer.kind === 'external'
      ? { kind: 'ip' as const, id: ip, name: resources ? ip : peer.name, detail: peer.name }
      : ownerOption(ownerById.get(peer.ownerId)!);
    const node = peer.kind === 'workload' ? nodeOption(peer.node) : { kind: 'node' as const, id: 'external', name: 'External', detail: '' };
    return { resource: { ...resource, side }, node: { ...node, side } };
  }
  const source = fields('source');
  const destination = fields('destination');
  const direction = flowDirection(flow);
  const dropped = metric !== 'dns' && flow.drops > 0;
  return (
    <div className="flow-row" data-selected={active || undefined}
      onMouseEnter={() => onHover?.(flow.id, true)} onMouseLeave={() => onHover?.(flow.id, false)}>
      <button className="flow-row-trigger" type="button" title="Inspect flow"
        aria-label={`Inspect flow from ${source.resource.name} to ${destination.resource.name}`}
        aria-pressed={active} onClick={() => onInspect(flow.id)} />
      <div className="flow-row-main">
        <span className="flow-route">
          <FlowField option={source.resource} onFilter={onFilter} />
          <ArrowRight size={13} aria-hidden="true" />
          <FlowField option={destination.resource} onFilter={onFilter} />
        </span>
        <span className="flow-nodes">
          <FlowField option={{ kind: 'direction', id: direction, name: directionLabels[direction], detail: '' }} onFilter={onFilter}
            className={direction === 'internal' ? 'direction-tag internal-tag' : 'direction-tag'} />
          {flow.dns && <FlowField option={{ kind: 'dns-response', id: flow.dns.responseCode, name: flow.dns.responseCode, detail: '' }}
            onFilter={onFilter} className={`dns-code dns-code-${dnsSeverity(flow.dns)}`} />}
          <FlowField option={source.node} onFilter={onFilter} /> <span aria-hidden="true">→</span> <FlowField option={destination.node} onFilter={onFilter} />
        </span>
      </div>
      <span className={metric === 'drops' && dropped ? 'flow-value issue-text' : 'flow-value'}>
        {dropped && <TriangleAlert size={13} className="issue-text" role="img" aria-label="Packet drops observed" />}
        {flowMetricValue(flow, metric)}
      </span>
    </div>
  );
}

function FlowEndpoint({ flow, side, resources, onPod }: {
  flow: TrafficFlow; side: 'source' | 'destination'; resources: boolean; onPod: (id: string) => void;
}) {
  const { endpoint, flowResource, podById } = useContext(SnapshotContext);
  const peer = endpoint(flow[side]);
  const podId = flow[`${side}PodId`];
  const pod = podId ? podById.get(podId) : undefined;
  const detail = peerDetail(peer);
  const metadata = resources ? [pod?.ip ?? (peer.kind === 'external' ? peer.name : undefined), detail].filter(Boolean).join(' · ') : detail;
  return (
    <div>
      <dt>{side === 'source' ? 'Source' : 'Destination'}{pod ? ' pod' : resources ? ' IP' : ''}</dt>
      <dd>
        {pod ? <button className="endpoint-button" type="button" onClick={() => onPod(pod.id)}>{pod.name}</button> :
          resources ? flowResource(flow, side).name : peer.name}
        <small>{metadata}</small>
      </dd>
    </div>
  );
}

function FlowDetails({ flow, close, resources, onPod }: {
  flow: TrafficFlow; close: () => void; resources: boolean; onPod: (id: string) => void;
}) {
  const { flowDirection, endpoint, health } = useContext(SnapshotContext);
  const sourcePeer = endpoint(flow.source);
  const destinationPeer = endpoint(flow.destination);
  const policyDetails = health?.policies.details ?? [];
  const sourcePolicies = sourcePeer.kind === 'workload' ? policyDetails.filter(policy => policy.namespace === sourcePeer.namespace) : [];
  const destinationPolicies = destinationPeer.kind === 'workload' ? policyDetails.filter(policy => policy.namespace === destinationPeer.namespace) : [];
  const candidatePolicyBlocks = flow.drops > 0 ? [
    ...(flowDirection(flow) !== 'ingress' ? sourcePolicies.filter(policy => policy.defaultDenyEgress).map(policy => `${policy.namespace}/${policy.name} egress`) : []),
    ...(flowDirection(flow) !== 'egress' ? destinationPolicies.filter(policy => policy.defaultDenyIngress).map(policy => `${policy.namespace}/${policy.name} ingress`) : []),
  ] : [];
  return (
    <section className="inspector" aria-labelledby="flow-details-title">
      <div className="section-heading">
        <h2 id="flow-details-title">Flow details</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Direction</dt><dd>{directionLabels[flowDirection(flow)]}</dd></div>
        <FlowEndpoint flow={flow} side="source" resources={resources} onPod={onPod} />
        <FlowEndpoint flow={flow} side="destination" resources={resources} onPod={onPod} />
        <div><dt>Rate</dt><dd>{formatRate(flow.mbps)}</dd></div>
        <div><dt>Packet drops</dt><dd>{formatPacketsPerSecond(flow.drops)}{flow.cause && <small className="issue-text">{flow.cause}</small>}</dd></div>
        {flow.drops > 0 && policyDetails.length > 0 && <div><dt>Policy correlation</dt><dd>{candidatePolicyBlocks.length > 0 ? `Possible block: ${candidatePolicyBlocks.join(', ')}` : 'No matching default-deny policy identified'}<small>Correlation based on namespace policy scope; verify rule selectors.</small></dd></div>}
        {(flow.rttMs !== null || !flow.dns) && <div><dt>TCP RTT p95</dt><dd>{flow.rttMs === null ? 'Unavailable' : formatMilliseconds(flow.rttMs)}<small>{flow.rttSamples.toLocaleString()} samples</small></dd></div>}
        {flow.dns && <>
          {flow.dns.name && <div><dt>DNS name</dt><dd>{flow.dns.name}</dd></div>}
          {flow.dns.queryType && <div><dt>DNS query type</dt><dd>{flow.dns.queryType}</dd></div>}
          <div><dt>DNS response</dt><dd>{flow.dns.responseCode}</dd></div>
          <div><dt>DNS latency</dt><dd>{flow.dns.latencyMs === null ? 'Unavailable' : formatMilliseconds(flow.dns.latencyMs)}</dd></div>
        </>}
        {flow.loki && <>
          {flow.loki.protocol && <div><dt>Protocol</dt><dd>{flow.loki.protocol}</dd></div>}
          {(flow.loki.sourcePort != null || flow.loki.destinationPort != null) && <div><dt>Ports</dt><dd>{flow.loki.sourcePort ?? '—'} → {flow.loki.destinationPort ?? '—'}</dd></div>}
          {(flow.loki.bytes != null || flow.loki.packets != null) && <div><dt>Packets / bytes</dt><dd>{flow.loki.packets?.toLocaleString() ?? '—'} · {flow.loki.bytes == null ? '—' : formatBytes(flow.loki.bytes)}</dd></div>}
          {flow.loki.interfaces.length > 0 && <div><dt>Interfaces</dt><dd>{flow.loki.interfaces.join(', ')}</dd></div>}
          {flow.loki.networkNames.length > 0 && <div><dt>Networks</dt><dd>{flow.loki.networkNames.join(', ')}</dd></div>}
          {flow.loki.flags.length > 0 && <div><dt>TCP flags</dt><dd>{flow.loki.flags.join(', ')}</dd></div>}
          {flow.loki.dropCause && <div><dt>Drop cause</dt><dd>{flow.loki.dropCause}</dd></div>}
          {flow.loki.dropState && <div><dt>Drop state</dt><dd>{flow.loki.dropState}</dd></div>}
          {flow.loki.dscp != null && <div><dt>DSCP</dt><dd>{flow.loki.dscp}</dd></div>}
          {flow.loki.rttMs != null && <div><dt>Observed RTT</dt><dd>{formatMilliseconds(flow.loki.rttMs)}</dd></div>}
        </>}
        {flow.tls && <>
          {flow.tls.versions.length > 0 && <div><dt>TLS version</dt><dd>{flow.tls.versions.join(', ')}</dd></div>}
          {flow.tls.flags.length > 0 && <div><dt>TLS flags</dt><dd>{flow.tls.flags.join(', ')}</dd></div>}
          {flow.tls.groups.length > 0 && <div><dt>TLS group</dt><dd>{flow.tls.groups.join(', ')}</dd></div>}
          {flow.tls.packetTypes.length > 0 && <div><dt>TLS packet type</dt><dd>{flow.tls.packetTypes.join(', ')}</dd></div>}
        </>}
      </dl>
    </section>
  );
}

function OwnerDetails({ id, close, onPod, onFilter, filtered, hasFilters, filteredPodIds, podPage, pageSize, onPodPage, onPodHover, query, onQueryChange, sort, onSortChange }: { id: string; close: () => void; onPod: (id: string) => void;
  onFilter: (option: FilterOption) => void; filtered: boolean; podPage: number; pageSize: number; onPodPage: (page: number) => void;
  onPodHover: (id: string, over: boolean) => void; hasFilters?: boolean; filteredPodIds?: Set<string>;
  query: string; onQueryChange: (query: string) => void; sort: ListSort; onSortChange: (sort: ListSort) => void }) {
  const { ownerById, nodeById, placementsFor, podsForOwner, health } = useContext(SnapshotContext);
  const owner = ownerById.get(id)!;
  const ownerHealth = health?.workloads.find(workload => workload.id === id);
  const locations = placementsFor(id);
  const pods = filterAndSort(podsForOwner(id).filter(pod => !filteredPodIds || filteredPodIds.has(pod.id)), query, sort,
    pod => pod.name, pod => `${pod.name} ${pod.node} ${pod.namespace} ${pod.ip}`, pod => ({ node: pod.node }));
  const pages = pageCount(pods.length, pageSize);
  const range = pageRange(pods.length, podPage, pageSize);
  return (
    <section className="inspector" aria-labelledby="owner-details-title">
      <div className="section-heading">
        <h2 id="owner-details-title">Workload owner details</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Name</dt><dd><button className="inspector-title-button" type="button" onClick={() => onFilter(ownerOption(owner))}
          disabled={filtered} title={filtered ? 'Already filtered to this owner' : 'Filter to this owner'}>{owner.name}</button></dd></div>
        <div><dt>Namespace</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter({ kind: 'namespace', id: owner.namespace, name: owner.namespace, detail: '' })}>{owner.namespace}</button></dd></div>
        <div><dt>Kind</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter(ownerKindOption(owner.kind))}>{owner.kind}</button></dd></div>
        {owner.image && <div><dt>Image</dt><dd>{owner.image}</dd></div>}
        {owner.version && <div><dt>Version</dt><dd>{owner.version}</dd></div>}
        {owner.rolloutAgeMs != null && <div><dt>Rollout age</dt><dd>{Math.round(owner.rolloutAgeMs / 3_600_000)}h</dd></div>}
        <div><dt>Pods</dt><dd>{pods.length}</dd></div>
        {ownerHealth && <><div><dt>Status</dt><dd>{ownerHealth.healthy ? 'Healthy' : 'Needs attention'}</dd></div>
          <div><dt>Replicas</dt><dd>{ownerHealth.available ?? ownerHealth.ready ?? 0}/{ownerHealth.desired ?? '—'}</dd></div>
          {ownerHealth.restarts != null && ownerHealth.restarts > 0 && <div><dt>Restarts</dt><dd>{formatCompactNumber(ownerHealth.restarts)}</dd></div>}</>}
      </dl>
      <ListControls query={query} onQueryChange={onQueryChange} sort={sort} onSortChange={onSortChange}
        sortOptions={[{ id: 'name', name: 'Name A–Z' }, { id: 'name-desc', name: 'Name Z–A' }, { id: 'node', name: 'Node' }]}
        placeholder="Search pods" label="Search pods" />
      <dl className="details">
        {locations.map(location => (
          <div key={location.id}><dt><button className="endpoint-button" type="button" onClick={() => onFilter(nodeOption(nodeById.get(location.nodeId)!))}>{nodeById.get(location.nodeId)!.name}</button></dt><dd>{location.pods} {location.pods === 1 ? 'pod' : 'pods'}</dd></div>
        ))}
      </dl>
      <details key={id} className="owner-pod-list" open>
        <summary>Pods{(hasFilters || query.trim()) && ' (filtered)'} ({pods.length})</summary>
        <PagedList total={pods.length} page={podPage} pageSize={pageSize} onPage={onPodPage}
          ariaLabel={`Pods for ${owner.name}`}>
          <ul className="owner-pod-page">
              {pods.map(pod => (
                <li key={pod.id}><button type="button" style={{ borderLeftColor: categoricalColor(pod.id, podPalette) }} onClick={() => onPod(pod.id)}
                  onPointerEnter={() => onPodHover(pod.id, true)} onPointerLeave={() => onPodHover(pod.id, false)}
                  onFocus={() => onPodHover(pod.id, true)} onBlur={() => onPodHover(pod.id, false)}>
                  <span>{pod.name}</span><small>{pod.node}</small>
                </button></li>
              ))}
          </ul>
        </PagedList>
        {pages > 1 && <div className="floor-pagination">
          <button type="button" className="icon-button" title="Previous pod page" aria-label="Previous pod page"
            disabled={podPage === 0} onClick={() => onPodPage(podPage - 1)}><ChevronUp size={17} /></button>
          <span aria-live="polite">Pods {range.start}–{range.end} of {pods.length}</span>
          <button type="button" className="icon-button" title="Next pod page" aria-label="Next pod page"
            disabled={podPage >= pages - 1} onClick={() => onPodPage(podPage + 1)}><ChevronDown size={17} /></button>
        </div>}
      </details>
    </section>
  );
}

function NamespaceDetails({ name, close, onOwnerFilter, onPodFilter, onFilter, filtered, hasFilters, filteredOwnerIds, filteredPodIds, page, pageSize, onPage, onHover, content = 'owners', modeControls, query, onQueryChange, sort, onSortChange }: { name: string; close: () => void; onOwnerFilter: (id: string) => void;
  onPodFilter: (id: string) => void;
  onFilter: () => void; filtered: boolean; page: number; pageSize: number; onPage: (page: number) => void; onHover: (id: string, over: boolean) => void;
  content?: 'all' | 'owners' | 'resources'; modeControls?: ReactNode; hasFilters?: boolean; filteredOwnerIds?: Set<string>; filteredPodIds?: Set<string>;
  query: string; onQueryChange: (query: string) => void; sort: ListSort; onSortChange: (sort: ListSort) => void }) {
  const { namespaceByName, ownersFor, podsForOwner, podsForNamespace, directPodsForNamespace, health } = useContext(SnapshotContext);
  const namespace = namespaceByName.get(name);
  const owners = ownersFor(name).filter(owner => !filteredOwnerIds || filteredOwnerIds.has(owner.id));
  const directPods = directPodsForNamespace(name).filter(pod => !filteredPodIds || filteredPodIds.has(pod.id));
  const namespaceWorkloads = health?.workloads.filter(workload => workload.namespace === name) ?? [];
  const namespaceRestarts = namespaceWorkloads.reduce((total, workload) => total + (workload.restarts ?? 0), 0) + podsForNamespace(name).reduce((total, pod) => total + (pod.health?.restarts ?? 0), 0);
  const namespaceOoms = namespaceWorkloads.reduce((total, workload) => total + (workload.oomKills ?? 0), 0) + podsForNamespace(name).reduce((total, pod) => total + (pod.health?.oomKills ?? 0), 0);
  const namespacePending = podsForNamespace(name).filter(pod => pod.health?.ready === false).length;
  const children = content === 'resources' ? podsForNamespace(name).filter(pod => !filteredPodIds || filteredPodIds.has(pod.id)).map(pod => ({ type: 'pod' as const, pod })) :
    [...owners.map(owner => ({ type: 'owner' as const, owner })), ...directPods.map(pod => ({ type: 'pod' as const, pod }))];
  const visibleChildren = filterAndSort(children, query, sort,
    child => child.type === 'pod' ? child.pod.name : child.owner.name,
    child => child.type === 'pod' ? `${child.pod.name} ${child.pod.namespace} ${child.pod.node} ${child.pod.ip}` : `${child.owner.name} ${child.owner.namespace} ${child.owner.kind}`,
    child => child.type === 'pod' ? { node: child.pod.node } : { kind: child.owner.kind, count: podsForOwner(child.owner.id).length });
  const pages = pageCount(visibleChildren.length, pageSize);
  const range = pageRange(visibleChildren.length, page, pageSize);
  return (
    <section className="inspector" aria-labelledby="namespace-details-title">
      <div className="section-heading">
        <h2 id="namespace-details-title">Namespace details</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Name</dt><dd><button className="inspector-title-button" type="button" onClick={onFilter}
          disabled={filtered} title={filtered ? 'Already filtered to this namespace' : 'Filter to this namespace'}>{name}</button></dd></div>
        <div><dt>Pods</dt><dd>{namespace?.pods ?? 0}</dd></div>
        {namespaceWorkloads.length > 0 && <div><dt>Workloads</dt><dd>{namespaceWorkloads.filter(workload => workload.healthy).length}/{namespaceWorkloads.length} healthy</dd></div>}
        {namespaceRestarts > 0 && <div><dt>Restarts</dt><dd>{formatCompactNumber(namespaceRestarts)}</dd></div>}
        {namespaceOoms > 0 && <div><dt>OOM kills</dt><dd>{formatCompactNumber(namespaceOoms)}</dd></div>}
        {namespacePending > 0 && <div><dt>Not ready</dt><dd>{namespacePending} pods</dd></div>}
        {health && <div><dt>Policy</dt><dd>{health.policies.total > 0 ? `${health.policies.details?.filter(policy => policy.namespace === name).length ?? 0} policies` : 'No policy data'}</dd></div>}
        {health?.policies.details && health.policies.details.filter(policy => policy.namespace === name).length > 0 && <>
          <div><dt>Policy coverage</dt><dd>{health.policies.details.filter(policy => policy.namespace === name).reduce((sum, policy) => sum + policy.selectedPods, 0)} selected pods</dd></div>
          <div><dt>Default deny</dt><dd>{health.policies.details.filter(policy => policy.namespace === name).some(policy => policy.defaultDenyIngress) ? 'Ingress' : 'No ingress'} · {health.policies.details.filter(policy => policy.namespace === name).some(policy => policy.defaultDenyEgress) ? 'Egress' : 'No egress'}</dd></div>
        </>}
        {health?.servicesDetail && <div><dt>Services</dt><dd>{health.servicesDetail.filter(service => service.namespace === name).length} observed</dd></div>}
        {health?.dependencyDetail && <div><dt>Dependencies</dt><dd>{health.dependencyDetail.filter(dependency => dependency.source.includes(name) || dependency.destination.includes(name)).length} observed</dd></div>}
      </dl>
      {modeControls}
      <ListControls query={query} onQueryChange={onQueryChange} sort={sort} onSortChange={onSortChange}
        sortOptions={[{ id: 'name', name: 'Name A–Z' }, { id: 'name-desc', name: 'Name Z–A' }, { id: 'count-desc', name: 'Pods high–low' }, { id: 'count-asc', name: 'Pods low–high' }, { id: 'kind', name: 'Kind' }, { id: 'node', name: 'Node' }]}
        placeholder="Search contents" label="Search contents" />
      <details className="owner-pod-list" open>
        <summary>Contents{(hasFilters || query.trim()) && ' (filtered)'} ({visibleChildren.length})</summary>
        <PagedList total={visibleChildren.length} page={page} pageSize={pageSize} onPage={onPage}
          ariaLabel={`${content === 'resources' ? 'Resources' : 'Workload owners'} in ${name}`}>
          <ul className="owner-pod-page">
              {visibleChildren.map(child => {
                if (child.type === 'pod') return <li key={child.pod.id}><button type="button" style={{ borderLeftColor: categoricalColor(child.pod.id, podPalette) }} onClick={() => onPodFilter(child.pod.id)}
                  onPointerEnter={() => onHover(child.pod.id, true)} onPointerLeave={() => onHover(child.pod.id, false)}
                  onFocus={() => onHover(child.pod.id, true)} onBlur={() => onHover(child.pod.id, false)}>
                  <span>{child.pod.name}</span><small>Pod · {child.pod.node}</small>
                </button></li>;
                const podsForOwnerCount = podsForOwner(child.owner.id).length;
                return <li key={child.owner.id}><button type="button" style={{ borderLeftColor: categoricalColor(child.owner.id, ownerPalette) }} onClick={() => onOwnerFilter(child.owner.id)}
                  onPointerEnter={() => onHover(child.owner.id, true)} onPointerLeave={() => onHover(child.owner.id, false)}
                  onFocus={() => onHover(child.owner.id, true)} onBlur={() => onHover(child.owner.id, false)}>
                  <span>{child.owner.name}</span><small>{child.owner.kind} · {podsForOwnerCount} {podsForOwnerCount === 1 ? 'pod' : 'pods'}</small>
                </button></li>;
              })}
          </ul>
        </PagedList>
        {pages > 1 && <div className="floor-pagination">
          <button type="button" className="icon-button" title="Previous owner page" aria-label="Previous owner page"
            disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronUp size={17} /></button>
              <span aria-live="polite">Items {range.start}–{range.end} of {visibleChildren.length}</span>
          <button type="button" className="icon-button" title="Next owner page" aria-label="Next owner page"
              disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronDown size={17} /></button>
        </div>}
      </details>
    </section>
  );
}

function PodDetails({ pod, close, direction, onDirection, onFilter, showDirection }: {
  pod: Pod; close: () => void; direction: PodDirection; onDirection: (direction: PodDirection) => void;
  onFilter: (option: FilterOption) => void; showDirection: boolean;
}) {
  const { ownerById, nodeById } = useContext(SnapshotContext);
  const owner = pod.ownerId ? ownerById.get(pod.ownerId) : undefined;
  return (
    <section className="inspector pod-inspector" aria-labelledby="pod-details-title">
      <div className="section-heading">
        <h2 id="pod-details-title">Pod details</h2>
        <button className="icon-button" type="button" title="Clear pod selection" aria-label="Clear pod selection" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Name</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter(podOption(pod))}>{pod.name}</button></dd></div>
        <div><dt>Namespace</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter({ kind: 'namespace', id: pod.namespace, name: pod.namespace, detail: '' })}>{pod.namespace}</button></dd></div>
        <div><dt>Node</dt><dd><button className="endpoint-button" type="button" onClick={() => {
          const node = [...nodeById.values()].find(item => item.name === pod.node);
          if (node) onFilter(nodeOption(node));
        }}>{pod.node}</button></dd></div>
        <div><dt>IP address</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter({ kind: 'ip', id: pod.ip, name: pod.ip, detail: pod.name })}>{pod.ip}</button></dd></div>
        <div><dt>CPU</dt><dd>{formatCpu(pod.cpuCores)}</dd></div>
        <div><dt>Memory</dt><dd>{formatBytes(pod.memoryBytes)}</dd></div>
        {pod.image && <div><dt>Image</dt><dd>{pod.image}</dd></div>}
        {pod.qosClass && <div><dt>QoS class</dt><dd>{pod.qosClass}</dd></div>}
        {pod.security && <div><dt>Security</dt><dd>{[pod.security.privileged && 'Privileged', pod.security.hostNetwork && 'Host network', pod.security.runAsRoot && 'Root'].filter(Boolean).join(' · ') || 'Restricted'}</dd></div>}
        {pod.health?.ready != null && <div><dt>Status</dt><dd>{pod.health.ready ? 'Ready' : 'Not ready'}</dd></div>}
        {pod.health?.restarts != null && pod.health.restarts > 0 && <div><dt>Restarts</dt><dd>{formatCompactNumber(pod.health.restarts)}</dd></div>}
        {pod.health?.oomKills != null && pod.health.oomKills > 0 && <div><dt>OOM kills</dt><dd>{formatCompactNumber(pod.health.oomKills)}</dd></div>}
        {pod.health?.reason && <div><dt>Last reason</dt><dd>{pod.health.reason}</dd></div>}
        {owner && <div><dt>Owner</dt><dd><button className="endpoint-button" type="button" onClick={() => onFilter(ownerOption(owner))}>{owner.name}</button><small>{owner.kind}</small></dd></div>}
      </dl>
      {showDirection && <div className="metric-controls" role="group" aria-label="Pod traffic direction">
        {podDirections.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={direction === id} onClick={() => onDirection(id)}>{name}</button>
        ))}
      </div>}
    </section>
  );
}

function RouteDetails({ route, focusedFlow, metric, close, resources, onFlow, onFilter, onHover }: {
  route: Route; focusedFlow: TrafficFlow; metric: Metric; close: () => void; resources: boolean; onFlow: (id: string) => void;
  onFilter: (option: FilterOption) => void; onHover?: (id: string, hovered: boolean) => void;
}) {
  const [limit, setLimit] = useState(pageSize);
  const dnsSummary = metric === 'dns' ? summarizeDns(route.flows) : undefined;
  const tlsSummary = metric === 'tls' ? summarizeTls(route.flows) : undefined;
  const ranked = useMemo(() => [focusedFlow, ...route.flows.filter(flow => flow !== focusedFlow).sort(compareFlows(metric))],
    [route.flows, metric, focusedFlow]);
  return (
    <section className="inspector" aria-labelledby="route-details-title">
      <div className="section-heading">
        <h2 id="route-details-title">Aggregated flow</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Direction</dt><dd>{directionLabels[route.direction]}</dd></div>
        <div><dt>Source</dt><dd>{route.source.name}</dd></div>
        <div><dt>Destination</dt><dd>{route.destination.name}</dd></div>
        <div><dt>Throughput</dt><dd>{formatRate(route.mbps)} · {route.flows.length} {route.flows.length === 1 ? 'flow' : 'flows'}</dd></div>
        <div><dt>Packet drops</dt><dd>{formatPacketsPerSecond(route.drops)}</dd></div>
        {dnsSummary ? <>
          <div><dt>DNS p95 latency</dt><dd>{dnsSummary.p95Ms === null ? 'Unavailable' : formatMilliseconds(dnsSummary.p95Ms)}</dd></div>
          <div><dt>DNS responses</dt><dd>{dnsResponseSummary(dnsSummary)}</dd></div>
        </> : tlsSummary ? <>
          <div><dt>TLS flows</dt><dd>{tlsSummary.count}</dd></div>
          {tlsSummary.versions.length > 0 && <div><dt>TLS versions</dt><dd>{tlsSummary.versions.join(', ')}</dd></div>}
          {tlsSummary.packetTypes.length > 0 && <div><dt>TLS packet types</dt><dd>{tlsSummary.packetTypes.join(', ')}</dd></div>}
        </> : <div><dt>Highest flow p95</dt><dd>{route.rttMs === null ? 'Unavailable' : `${formatMilliseconds(route.rttMs)} TCP RTT`}</dd></div>}
      </dl>
      <div className="route-members">
        <h4>Flows on this link</h4>
        {ranked.slice(0, limit).map(flow => (
          <FlowRow key={flow.id} flow={flow} metric={metric} showPods resources={resources} active={flow === focusedFlow}
            onInspect={onFlow} onFilter={onFilter} onHover={onHover} />
        ))}
        {limit < ranked.length && (
          <button type="button" onClick={() => setLimit(value => value + pageSize)}>
            Show more on this link ({limit} of {ranked.length})
          </button>
        )}
      </div>
    </section>
  );
}

export type TopologyAppProps = {
  /** Override the standalone Vite data-source detection for an embedded host. */
  kubernetesAvailable?: boolean;
  /** Embedded hosts such as Headlamp already provide the application header. */
  embedded?: boolean;
  initialDataSource?: 'mock' | 'kubernetes';
  initialSourceSettings?: Partial<SourceSettings>;
};

export function App({ kubernetesAvailable: kubernetesOverride, embedded = false, initialDataSource, initialSourceSettings }: TopologyAppProps = {}) {
  const kubernetesAvailable = kubernetesOverride ?? kubernetesDataSourceEnabled();
  const initialSettings: SourceSettings = {
    kubernetes: initialSourceSettings?.kubernetes ?? kubernetesAvailable,
    prometheus: initialSourceSettings?.prometheus ?? true,
    loki: initialSourceSettings?.loki ?? true,
  };
  const [dataSource, setDataSource] = useState<DataSourceKind>(() => initialDataSource ?? (kubernetesAvailable ? 'kubernetes' : 'mock'));
  const [sourceSettings, setSourceSettings] = useState<SourceSettings>(initialSettings);
  const [snapshot, setSnapshot] = useState<Topology | null>(() => kubernetesAvailable ? null : defaultSnapshot);
  const [capabilities, setCapabilities] = useState<KubernetesCapabilities>();
  const [connectionError, setConnectionError] = useState<string>();
  const [loading, setLoading] = useState(kubernetesAvailable);
  const [queryProgress, setQueryProgress] = useState<QueryProgress[]>(() => kubernetesAvailable ? initialQueryProgress(sourceSettings) : []);

  const loadCluster = useCallback(async () => {
    if (dataSource === 'mock') return;
    setLoading(true);
    setQueryProgress(initialQueryProgress(sourceSettings, dataSource));
    try {
      const onQueryProgress = (progress: QueryProgress) => setQueryProgress(current => {
        const index = current.findIndex(item => item.id === progress.id);
        if (index < 0) return [...current, progress];
        const next = [...current]; next[index] = progress; return next;
      });
      const result = dataSource === 'kubernetes'
        ? await loadKubernetesSnapshot({ prometheus: sourceSettings.prometheus, loki: sourceSettings.loki, onQueryProgress })
        : await loadObservedSnapshot(dataSource, { onQueryProgress });
      setSnapshot(result.snapshot);
      setCapabilities(result.capabilities);
      setConnectionError(undefined);
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : 'Unable to load Kubernetes data');
    } finally {
      setLoading(false);
    }
  }, [dataSource, kubernetesAvailable, sourceSettings]);

  useEffect(() => {
    if (dataSource !== 'mock') void loadCluster();
  }, [dataSource, loadCluster]);

  function applyDataSourceSettings(next: DataSourceKind, nextSettings: SourceSettings) {
    setConnectionError(undefined);
    const lokiAvailable = Boolean(capabilities?.lokiApi ?? capabilities?.netobserv);
    const effectiveSource = next === 'mock'
      ? 'mock'
      : nextSettings.kubernetes && kubernetesAvailable
        ? 'kubernetes'
        : nextSettings.prometheus && capabilities?.prometheusApi
          ? (nextSettings.loki && lokiAvailable ? 'combined' : 'prometheus')
          : nextSettings.loki && lokiAvailable
            ? 'loki'
            : 'mock';
    const settingsUnchanged = sourceSettings.kubernetes === nextSettings.kubernetes && sourceSettings.prometheus === nextSettings.prometheus && sourceSettings.loki === nextSettings.loki;
    if (effectiveSource === dataSource && settingsUnchanged) return;
    setSourceSettings(nextSettings);
    setDataSource(effectiveSource);
    if (effectiveSource === 'mock') {
      setLoading(false);
      setSnapshot(generateMockSnapshot());
    } else {
      // Keep the current scene during a refresh so the progress overlay can
      // show query completion without flashing back to a blank screen.
      if (dataSource !== 'kubernetes') setSnapshot(null);
      setLoading(true);
    }
  }

  if (!snapshot) {
    return <DataSourceState loading={loading} error={connectionError} queries={queryProgress} onRetry={() => void loadCluster()} />;
  }

  return (
    <SnapshotContext.Provider value={snapshot}>
      <TopologyViewer embedded={embedded} dataSource={dataSource} capabilities={capabilities} connectionError={connectionError} loading={loading} queryProgress={queryProgress}
        kubernetesAvailable={kubernetesAvailable} sourceSettings={sourceSettings} onApplyDataSourceSettings={applyDataSourceSettings}
        onRegenerate={() => dataSource === 'mock' ? setSnapshot(generateMockSnapshot()) : void loadCluster()} />
    </SnapshotContext.Provider>
  );
}

function DataSourceState({ loading, error, queries, onRetry }: { loading: boolean; error?: string; queries: QueryProgress[]; onRetry: () => void }) {
  if (!error) return <main className="data-source-state" aria-live="polite"><QueryLoadingOverlay queries={queries} /></main>;
  return (
    <main className="data-source-state" aria-live="polite">
      <section className="data-source-state-card" role={error ? 'alert' : 'status'}>
        <RefreshCw size={22} aria-hidden="true" />
        <h1>Unable to load Kubernetes data</h1>
        <p>{error}</p>
        <button type="button" onClick={onRetry}>Retry</button>
      </section>
    </main>
  );
}

function QueryLoadingOverlay({ queries }: { queries: QueryProgress[] }) {
  const completed = queries.filter(query => query.status === 'done').length;
  const total = queries.length;
  const pending = queries.find(query => query.status === 'running') ?? queries.find(query => query.status === 'pending');
  return <div className="query-loading-overlay" role="status" aria-live="polite">
    <section className="query-loading-card">
      <div className="query-loading-heading"><RefreshCw className="data-source-spinner" size={18} /><div><strong>Loading cluster data</strong><small>{completed} of {total || 1} query groups complete</small></div></div>
      <div className="query-progress-track"><span style={{ width: `${total ? (completed / total) * 100 : 8}%` }} /></div>
      <ul className="query-progress-list">{queries.map(query => <li key={query.id} data-status={query.status}>
        <span className="query-progress-icon">{query.status === 'done' ? <Check size={13} /> : query.status === 'running' ? <RefreshCw className="data-source-spinner" size={12} /> : query.status === 'error' ? '!' : '·'}</span>
        <span>{query.label}</span><small>{query.status}</small>
      </li>)}</ul>
      <p>{pending ? `${pending.label}…` : 'Finalizing topology…'}</p>
    </section>
  </div>;
}

const sourceQueries = {
  kubernetes: [
    'GET /version, /api/v1, /apis (capability discovery)',
    'GET /api/v1/nodes, /api/v1/namespaces, /api/v1/pods',
    'GET /apis/apps/v1/{deployments,daemonsets,statefulsets,replicasets}',
    'GET /apis/batch/v1/{jobs,cronjobs}',
    'GET /apis/metrics.k8s.io/{version}/{nodes,pods} (when available)',
    'GET /api/v1/services, /apis/discovery.k8s.io/v1/endpointslices',
    'GET /api/v1/persistentvolumeclaims, /api/v1/events',
    'GET /apis/route.openshift.io/v1/routes (when available)',
    'GET /apis/networking.k8s.io/v1/networkpolicies',
    'GET /apis/policy/v1/poddisruptionbudgets',
    'GET /apis/autoscaling/v2/horizontalpodautoscalers',
    'GET /api/v1/serviceaccounts, /apis/rbac.authorization.k8s.io/v1/{rolebindings,clusterrolebindings}',
    'GET /apis/security.openshift.io/v1/securitycontextconstraints (when available)',
  ],
  prometheus: [
    'GET /api/v1/label/__name__/values (capability discovery)',
    'GET /api/v1/query (container and node CPU/memory usage)',
    'GET /api/v1/query (pod restarts and OOM events)',
    'GET /api/v1/query (node load, filesystem and pressure signals)',
    'GET /api/v1/query (CoreDNS request/error rates)',
    'GET /api/v1/query (Kubernetes API request rate, errors and p95 latency)',
    'GET /api/v1/query (NetObserv traffic, drops, RTT, DNS and external metrics)',
  ],
  loki: [
    'GET /loki/api/v1/query_range?query={service_name="netobserv-flowcollector"}',
    'Used to enrich flows with TLS, DNS names, external IPs, and packet metadata',
  ],
} as const;

function DataSourceSettings({ open, onClose, dataSource, sourceSettings, kubernetesAvailable, capabilities, onApply }: {
  open: boolean;
  onClose: () => void;
  dataSource: DataSourceKind;
  sourceSettings: SourceSettings;
  kubernetesAvailable: boolean;
  capabilities?: KubernetesCapabilities;
  onApply: (dataSource: DataSourceKind, sourceSettings: SourceSettings) => void;
}) {
  const [draftDataSource, setDraftDataSource] = useState<DataSourceKind>(dataSource === 'mock' ? 'mock' : 'kubernetes');
  const [draftSourceSettings, setDraftSourceSettings] = useState(sourceSettings);
  useEffect(() => {
    if (open) {
      setDraftDataSource(dataSource === 'mock' ? 'mock' : 'kubernetes');
      setDraftSourceSettings(sourceSettings);
    }
  }, [open, dataSource, sourceSettings]);
  const closeAndApply = () => { onApply(draftDataSource, draftSourceSettings); onClose(); };
  const setSource = (key: keyof SourceSettings, enabled: boolean) => setDraftSourceSettings({ ...draftSourceSettings, [key]: enabled });
  const modeAvailable = (mode: DataSourceKind) => mode === 'mock' || (mode === 'kubernetes' && kubernetesAvailable);
  if (!open) return null;
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeAndApply(); }}>
    <section className="data-source-modal" role="dialog" aria-modal="true" aria-labelledby="data-source-title">
      <header className="data-source-modal-header"><div><h2 id="data-source-title">Data sources</h2><p>Choose where inventory and telemetry are read from.</p></div><button type="button" className="icon-button" aria-label="Close data source settings" onClick={closeAndApply}><X size={17} /></button></header>
      <div className="data-source-options">
        {(['kubernetes', 'mock'] as DataSourceKind[]).map(mode => <label key={mode} className={`data-source-option${draftDataSource === mode ? ' selected' : ''}${!modeAvailable(mode) ? ' disabled' : ''}`}>
          <input type="radio" name="topology-data-source" checked={draftDataSource === mode} disabled={!modeAvailable(mode)} onChange={() => setDraftDataSource(mode)} />
          <span><strong>{mode === 'kubernetes' ? 'Kubernetes cluster' : 'Mock data'}</strong><small>{mode === 'kubernetes' ? (kubernetesAvailable ? 'Use the cluster and selected telemetry sources below' : 'Not included in this build') : 'Generated locally in the browser'}</small></span>
        </label>)}
      </div>
      <h3 className="data-source-section-title">Cluster telemetry sources</h3>
      <div className="source-toggles">
        {(Object.keys(sourceQueries) as Array<keyof typeof sourceQueries>).map(source => {
          const sourceName = source === 'kubernetes' ? 'Kubernetes API' : source === 'prometheus' ? 'Prometheus / NetObserv' : 'Loki / NetObserv records';
          const available = source === 'kubernetes' ? kubernetesAvailable : source === 'prometheus' ? Boolean(capabilities?.prometheusApi) : Boolean(capabilities?.lokiApi ?? capabilities?.netobserv);
          const description = source === 'kubernetes'
            ? 'Inventory, owners, placements, CPU and memory'
            : source === 'prometheus'
              ? (available ? 'Traffic, drops, RTT, DNS and external metrics' : 'Unavailable or not detected yet')
              : (available ? 'TLS, DNS names, IPs and packet metadata' : 'Available when NetObserv is detected');
          return <div className="source-toggle-group" key={source}>
            <label className={`source-toggle${!available ? ' disabled' : ''}`}><input type="checkbox" checked={draftSourceSettings[source]} disabled={!available} onChange={event => setSource(source, event.target.checked)} /><span><strong>{sourceName}</strong><small>{description}</small></span></label>
            <details className="source-query-details" open>
              <summary><span>Queries</span><small>{draftSourceSettings[source] ? 'enabled' : 'disabled'}</small></summary>
              <ul>{sourceQueries[source].map(query => <li key={query}>{query}</li>)}</ul>
            </details>
          </div>;
        })}
      </div>
      <footer className="data-source-modal-footer"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={closeAndApply}>Apply and reload</button></footer>
    </section>
  </div>;
}

function TopologyViewer({ embedded = false, onRegenerate, dataSource, capabilities, connectionError, loading, queryProgress, kubernetesAvailable, sourceSettings, onApplyDataSourceSettings }: {
  embedded?: boolean;
  onRegenerate: () => void; dataSource: DataSourceKind; capabilities?: KubernetesCapabilities; connectionError?: string; loading: boolean; queryProgress: QueryProgress[];
  kubernetesAvailable: boolean; sourceSettings: SourceSettings; onApplyDataSourceSettings: (dataSource: DataSourceKind, sourceSettings: SourceSettings) => void;
}) {
  const snapshot = useContext(SnapshotContext);
  const { nodeById, flows, endpoint, flowDirection,
    ownerById, podById, namespaceByName } = snapshot;
  const [layout, setLayout] = useState<Layout>('nodes');
  const [resourceGrouping, setResourceGrouping] = useState<SiteGrouping>('none');
  const [ownerGrouping, setOwnerGrouping] = useState<SiteGrouping>('none');
  const [nodeGrouping, setNodeGrouping] = useState<SiteGrouping>('none');
  const [nodeChildrenMode, setNodeChildrenMode] = useState<NodeChildMode>('all');
  const [nodeBrowserMode, setNodeBrowserMode] = useState<Exclude<NodeChildMode, 'all'>>('namespaces');
  const [nodeNestedPage, setNodeNestedPage] = useState(0);
  const [selectedNamespaceNode, setSelectedNamespaceNode] = useState<string>();
  const [namespaceChildrenMode, setNamespaceChildrenMode] = useState<'all' | 'owners' | 'resources'>('all');
  const [namespaceChildrenPageSizeSetting, setNamespaceChildrenPageSize] = useState(9);
  const [namespaceNestedPage, setNamespaceNestedPage] = useState<NamespaceChildPage | null>(null);
  const [ownerChildrenPageSizeSetting, setOwnerChildrenPageSize] = useState(9);
  const [nodeNamespacePageSizeSetting, setNodeNamespacePageSize] = useState(9);
  const [nodeChildrenPageSizeSetting, setNodeChildrenPageSize] = useState(9);
  const setSharedPageSize = (value: number) => {
    setNamespaceChildrenPageSize(value);
    setOwnerChildrenPageSize(value);
    setNodeNamespacePageSize(value);
    setNodeChildrenPageSize(value);
  };
  const [showChildPreviews, setShowChildPreviews] = useState(true);
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
  const [showDebugStats, setShowDebugStats] = useState(false);
  const [showDataSourceSettings, setShowDataSourceSettings] = useState(false);
  const [summaryCollapsed, setSummaryCollapsed] = useState(false);
  const [collapsedMetricCategories, setCollapsedMetricCategories] = useState<Record<string, boolean>>({ resources: true, application: true, security: true, network: true });
  const toggleMetricCategory = (id: string) => setCollapsedMetricCategories(current => {
    const nextOpen = Boolean(current[id]);
    return { resources: true, health: true, application: true, security: true, network: true, [id]: !nextOpen };
  });
  const [refreshInterval, setRefreshInterval] = useState(0);
  const [timeRange, setTimeRange] = useState('5m');
  const [cameraMode, setCameraMode] = useState<'overview' | 'first-person'>('overview');
  const [metric, setMetric] = useState<Metric>('traffic');
  const [filters, setFilters] = useState<FilterOption[]>([]);
  const [searchRevision, setSearchRevision] = useState(0);
  const [trafficScope, setTrafficScope] = useState<TrafficScope>('all');
  const [trafficFilter, setTrafficFilter] = useState<TrafficFilter>(() => defaultTrafficFilter('traffic'));
  const [flowQuery, setFlowQuery] = useState('');
  const [flowSort, setFlowSort] = useState<ListSort>('count-desc');
  const [panelTab, setPanelTab] = useState<'traffic' | 'insights' | 'operations'>('traffic');
  const [flowLimit, setFlowLimit] = useState(pageSize);
  const [viewportFlowLimit, setViewportFlowLimit] = useState(pageSize);
  const [running, setRunning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [viewRevision, setViewRevision] = useState(0);
  const [cameraResetTargetId, setCameraResetTargetId] = useState<string>();
  const [selection, setSelection] = useState<Selection>(null);
  const [hoveredFlowId, setHoveredFlowId] = useState<string>();
  const [podDirection, setPodDirection] = useState<PodDirection>('both');
  const [floorPage, setFloorPage] = useState<FloorPage | null>(null);
  const [ownerPodPage, setOwnerPodPage] = useState<OwnerPodPage | null>(null);
  const [namespaceChildPage, setNamespaceChildPage] = useState<NamespaceChildPage | null>(null);
  const [browsedGroupId, setBrowsedGroupId] = useState<string>();
  const [browserFocus, setBrowserFocus] = useState<{ id: string; revision: number }>();
  const [hoveredBrowserRow, setHoveredBrowserRow] = useState<{ browserId: string; rowId: string }>();
  const [hoveredOperationId, setHoveredOperationId] = useState<string>();
  const [nodeNamespaceQuery, setNodeNamespaceQuery] = useState('');
  const [nodeNamespaceSort, setNodeNamespaceSort] = useState<ListSort>('count-desc');
  const [nodeChildQuery, setNodeChildQuery] = useState('');
  const [nodeChildSort, setNodeChildSort] = useState<ListSort>('name');
  const [namespaceContentQuery, setNamespaceContentQuery] = useState('');
  const [namespaceContentSort, setNamespaceContentSort] = useState<ListSort>('name');
  const [ownerPodQuery, setOwnerPodQuery] = useState('');
  const [ownerPodSort, setOwnerPodSort] = useState<ListSort>('name');
  const [groupMemberQuery, setGroupMemberQuery] = useState('');
  const [groupMemberSort, setGroupMemberSort] = useState<ListSort>('name');
  const groupList = useRef<HTMLUListElement>(null);
  const flowsPanel = useRef<HTMLElement>(null);
  const flowMetricControls = useRef<HTMLDivElement>(null);
  const resources = layout === 'resources';
  const dnsMode = metric === 'dns';
  const tlsMode = metric === 'tls';
  const grouping = resources ? resourceGrouping : layout === 'owners' ? ownerGrouping : layout === 'nodes' ? nodeGrouping : 'none';
  const mapMetric = resources || dnsMode || tlsMode ? metric : 'traffic';
  const inventoryFilters = filters.filter(isInventoryFilter);
  const namespace = inventoryFilters.find(filter => filter.kind === 'namespace')?.id ?? 'all';
  const filteredOwnerId = inventoryFilters.find(filter => filter.kind === 'owner')?.id;
  const selectedPodId = inventoryFilters.find(filter => filter.kind === 'pod')?.id ??
    (selection?.type === 'pod' ? selection.id : undefined);
  const selectedPod = selectedPodId ? podById.get(selectedPodId) : undefined;
  const mapNamespace = namespace !== 'all' ? namespace : layout === 'nodes' ? 'all' :
    selectedPod?.namespace ?? (filteredOwnerId ? ownerById.get(filteredOwnerId)?.namespace : undefined) ?? 'all';
  useLayoutEffect(() => {
    if (layout === 'nodes' && namespace !== 'all' && nodeChildrenMode === 'namespaces') setNodeChildrenMode('all');
  }, [layout, namespace, nodeChildrenMode]);
  const canBrowseFloors = layout === 'nodes' && mapNamespace === 'all';
  // A selected node always has a details panel, even when an inventory filter
  // narrows the visible namespaces. The browser list itself remains filtered.
  const activeFloorPage = layout === 'nodes' ? floorPage : null;
  const resourceFlows = useMemo(() => flows.filter(flow => {
    if (filters.length && !matchesFilters(snapshot, filters, flow)) return false;
    if (!selectedPod) return true;
    return (podDirection !== 'outgoing' && flow.destinationPodId === selectedPod.id) ||
      (podDirection !== 'incoming' && flow.sourcePodId === selectedPod.id);
  }), [snapshot, flows, filters, podDirection, selectedPod]);
  const directionFlows = useMemo(() => {
    if (trafficScope === 'all') return resourceFlows;
    return resourceFlows.filter(flow => {
      const direction = flowDirection(flow);
      return trafficScope === 'external' ? direction !== 'internal' : direction === trafficScope;
    });
  }, [resourceFlows, trafficScope, flowDirection]);
  const quickFilterFlows = useMemo(() => {
    if (trafficFilter === 'top-100') return [...directionFlows].sort((a, b) => b.mbps - a.mbps).slice(0, 100);
    if (trafficFilter === 'bottom-100') return [...directionFlows].sort((a, b) => a.mbps - b.mbps).slice(0, 100);
    if (trafficFilter === 'top-drops-100') return [...directionFlows].sort((a, b) => b.drops - a.drops || b.mbps - a.mbps).slice(0, 100);
    if (trafficFilter === 'bottom-drops-100') return [...directionFlows].sort((a, b) => a.drops - b.drops || a.mbps - b.mbps).slice(0, 100);
    if (trafficFilter === 'top-latency-100' || trafficFilter === 'bottom-latency-100') {
      const measured = directionFlows.filter(flow => flow.rttMs !== null);
      return measured.sort((a, b) => trafficFilter === 'top-latency-100'
        ? b.rttMs! - a.rttMs! : a.rttMs! - b.rttMs!).slice(0, 100);
    }
    if (trafficFilter === 'top-dns-100') {
      return directionFlows.filter(flow => flow.dns).sort((a, b) =>
        (b.dns?.latencyMs ?? -1) - (a.dns?.latencyMs ?? -1) || b.mbps - a.mbps).slice(0, 100);
    }
    if (trafficFilter === 'dns-without-errors') return directionFlows.filter(flow => flow.dns?.responseCode === 'NOERROR');
    if (trafficFilter === 'dns-with-errors') return directionFlows.filter(flow => Boolean(flow.dns && flow.dns.responseCode !== 'NOERROR'));
    if (trafficFilter === 'top-tls-100') return directionFlows.filter(flow => flow.tls).sort((a, b) => b.mbps - a.mbps).slice(0, 100);
    return directionFlows;
  }, [directionFlows, trafficFilter]);
  const cardFlows = directionFlows;
  const scopedFlows = useMemo(() => dnsMode ? quickFilterFlows.filter(flow => flow.dns) : tlsMode ? quickFilterFlows.filter(flow => flow.tls) : quickFilterFlows, [dnsMode, tlsMode, quickFilterFlows]);
  const visibleFlows = useMemo(() => filterAndSort(scopedFlows, flowQuery, flowSort,
    flow => `${flow.source} ${flow.destination}`,
    flow => {
      const source = endpoint(flow.source);
      const destination = endpoint(flow.destination);
      return `${flow.id} ${source.name} ${destination.name} ${flow.sourceIp} ${flow.destinationIp} ${flowDirection(flow)} ${source.kind === 'workload' ? `${source.namespace} ${source.node.name}` : source.category} ${destination.kind === 'workload' ? `${destination.namespace} ${destination.node.name}` : destination.category} ${flow.dns?.responseCode ?? ''} ${flow.dns?.name ?? ''} ${flow.dns?.queryType ?? ''} ${flow.loki?.protocol ?? ''} ${flow.loki?.sourcePort ?? ''} ${flow.loki?.destinationPort ?? ''} ${flow.loki?.interfaces.join(' ') ?? ''} ${flow.loki?.flags.join(' ') ?? ''} ${flow.loki?.dropCause ?? ''}`;
    },
      flow => ({ count: metric === 'traffic' ? flow.mbps : metric === 'drops' ? flow.drops : metric === 'latency' ? (flow.rttMs ?? -1) : metric === 'dns' ? (flow.dns?.latencyMs ?? -1) : Number(Boolean(flow.tls)) })),
  [scopedFlows, flowQuery, flowSort, metric, endpoint, flowDirection]);
  const inventory = useMemo(() => filteredInventory(snapshot, filters, scopedFlows), [snapshot, filters, scopedFlows]);
  const showResourceEndpoints = resources || Boolean(inventory?.selectedIp);
  const floorsForNode = useCallback((id: string) => scopedNodeFloors(snapshot, id, inventory), [snapshot, inventory]);
  const nodeNamespacePageSize = resolveSmartPageSize(nodeNamespacePageSizeSetting,
    snapshot.nodes.map(node => floorsForNode(node.id).length));
  const nodeChildrenPageSize = resolveSmartPageSize(nodeChildrenPageSizeSetting,
    snapshot.nodes.map(node => nodeChildrenMode === 'resources'
      ? snapshot.podsForNode(node.name).length
      : new Set(snapshot.podsForNode(node.name).filter(pod => pod.ownerId).map(pod => pod.ownerId)).size));
  const namespaceChildrenPageSize = resolveSmartPageSize(namespaceChildrenPageSizeSetting,
    snapshot.namespaces.map(namespace => namespaceChildrenMode === 'resources'
      ? snapshot.podsForNamespace(namespace.name).length
      : snapshot.namespaceChildrenCount(namespace.name)));
  const ownerChildrenPageSize = resolveSmartPageSize(ownerChildrenPageSizeSetting,
    snapshot.owners.map(owner => snapshot.podsForOwner(owner.id).length));
  const ranked = visibleFlows;
  const visibleFlowLimit = Math.max(flowLimit, viewportFlowLimit);
  const selectedFlow = selection?.type === 'flow' ? scopedFlows.find(flow => flow.id === selection.id) : undefined;
  const selectedLink = selection?.type === 'route' ? selection : undefined;
  const focusedFlow = selectedLink?.flow ?? selectedFlow;
  const inspectedFlow = selectedFlow ?? (selectedLink?.route.flows.length === 1 ? focusedFlow : undefined);
  const activeOwners = useMemo(() => {
    const result = new Set<string>();
    if (selectedPod?.ownerId) result.add(selectedPod.ownerId);
    if (selection?.type === 'owner') result.add(selection.id);
    if (hoveredOperationId && ownerById.has(hoveredOperationId)) result.add(hoveredOperationId);
    if (focusedFlow) {
      for (const id of [focusedFlow.source, focusedFlow.destination]) {
        const peer = endpoint(id);
        if (peer.kind === 'workload') result.add(peer.ownerId);
      }
    }
    return result;
  }, [selection, focusedFlow, selectedPod, endpoint, hoveredOperationId, ownerById]);
  const map = useMemo(() => buildMap(snapshot, layout, mapNamespace, visibleFlows, activeOwners, {
    showIdlePeers: !dnsMode && !tlsMode && !filters.length && trafficScope === 'all' && trafficFilter === 'all', floorPage: activeFloorPage, selectedPod, focusedFlow, metric: mapMetric,
    inventory, grouping, namespaceChildPage: namespaceChildPage ?? undefined,
    childMode: layout === 'nodes' ? nodeChildrenMode : layout === 'namespaces' ? namespaceChildrenMode : undefined,
    namespacePageSize: layout === 'nodes' ? nodeNamespacePageSize : undefined, childPageSize: layout === 'nodes' ? nodeChildrenPageSize : undefined,
    namespaceChildPageSize: layout === 'namespaces' ? namespaceChildrenPageSize : undefined, ownerPageSize: layout === 'owners' ? ownerChildrenPageSize : undefined,
    showPreview: showChildPreviews, namespaceNestedPage: namespaceNestedPage ?? undefined, nodeNestedPage,
    nodeNamespaceQuery, nodeNamespaceSort, nodeChildQuery, nodeChildSort, namespaceContentQuery, namespaceContentSort, ownerPodQuery, ownerPodSort }),
  [snapshot, layout, mapNamespace, visibleFlows, activeOwners, dnsMode, tlsMode, filters.length, trafficScope, trafficFilter, activeFloorPage, selectedPod, focusedFlow, mapMetric,
    inventory, grouping, namespaceChildPage, nodeChildrenMode, namespaceChildrenMode, nodeNamespacePageSize, nodeChildrenPageSize,
    namespaceChildrenPageSize, ownerChildrenPageSize, namespaceNestedPage, nodeNestedPage, showChildPreviews,
    nodeNamespaceQuery, nodeNamespaceSort, nodeChildQuery, nodeChildSort, namespaceContentQuery, namespaceContentSort, ownerPodQuery, ownerPodSort]);
  const browsedGroup = map.siteGroups.find(group => group.id === browsedGroupId);
  const parentGroup = browsedGroup?.ownerId ?
    map.siteGroups.find(group => group.containsOwners && group.namespace === browsedGroup.namespace) : undefined;
  const groupMembers = useMemo(() => {
    if (!browsedGroup) return [];
    const memberIds = new Set(browsedGroup.memberIds);
    const members = browsedGroup.containsOwners ? map.siteGroups.filter(group => memberIds.has(group.id)).map(group => ({
      id: group.id, name: group.name, color: categoricalColor(group.ownerId ?? group.id, ownerPalette), detail: `${group.kind} · ${group.count} ${group.count === 1 ? 'pod' : 'pods'}`,
    })) : map.sites.filter(site => memberIds.has(site.id)).map(site => {
      const pod = site.resource?.kind === 'pod' ? site.resource.pod : undefined;
      const podCount = site.owner?.pods.length ?? 0;
      const detail = site.owner ? `${site.owner.kind} · ${podCount} ${podCount === 1 ? 'pod' : 'pods'}` :
        pod ? `${pod.node} · ${pod.ip}` : site.detail;
      return { id: site.id, name: site.name,
        color: pod ? categoricalColor(pod.id, podPalette) : site.owner ? categoricalColor(site.id, ownerPalette) : site.namespace ? snapshot.namespaceByName.get(site.namespace)?.color : site.nodeColor,
        detail };
    });
    return filterAndSort(members, groupMemberQuery, groupMemberSort, member => member.name,
      member => `${member.name} ${member.detail}`, member => ({
        count: Number(member.detail.match(/\d+/)?.[0] ?? 0),
        kind: member.detail.split(' · ')[0],
      }));
  }, [browsedGroup, map.siteGroups, map.sites, groupMemberQuery, groupMemberSort]);
  const compactView = map.sites.length > compactSiteThreshold;
  const browsingNode = floorPage && layout === 'nodes' ? nodeById.get(floorPage.nodeId) : undefined;
  const browserFloors = useMemo(() => {
    if (!browsingNode) return [];
    const floors = floorsForNode(browsingNode.id).filter(floor => !inventory || inventory.namespaces.has(floor.namespace));
    return filterAndSort(floors, nodeNamespaceQuery, nodeNamespaceSort, floor => floor.namespace,
      floor => `${floor.namespace} ${floor.pods}`, floor => ({ count: floor.pods }));
  }, [browsingNode, floorsForNode, inventory, nodeNamespaceQuery, nodeNamespaceSort]);
  const selectedPeer = selection?.type === 'peer' ? snapshot.externals.find(peer => peer.id === selection.id) : undefined;
  const hasNetworkMetrics = flows.length > 0;
  const showTrafficTable = hasNetworkMetrics && !browsingNode && !browsedGroup && (!selection || selection.type === 'flow' || selection.type === 'route');
  const hasSidePanelContent = Boolean(activeFloorPage || browsingNode || browsedGroup || selection || selectedPod);
  const peerSiteId = selectedPeer && (resources ? `ip:${selectedPeer.ip}` : selectedPeer.id);
  const peerTraffic = peerSiteId && map.sites.find(site => site.id === peerSiteId)?.detail;
  const pickedSiteId = peerSiteId ?? (layout === 'resources' && selection?.type === 'pod' ? selection.id :
    layout === 'owners' && selection?.type === 'owner' ? selection.id :
    layout === 'namespaces' && selection?.type === 'namespace' ? selection.id :
    layout === 'namespaces' && selection?.type === 'owner' ? ownerById.get(selection.id)?.namespace :
    layout === 'nodes' && selection?.type === 'namespace' ? selectedNamespaceNode :
    compactView ? (layout === 'owners' && selection?.type === 'owner' ? selection.id :
      layout === 'namespaces' && mapNamespace !== 'all' ? mapNamespace : undefined) : undefined);
  const browsingId = browsedGroup?.id ?? browsingNode?.id;
  const focusedBrowser = browserFocus?.id === browsingId ? browserFocus : undefined;
  const cameraTargetId = focusedBrowser?.id ?? focusedFlow?.id ?? pickedSiteId;
  const focusId = cameraTargetId === cameraResetTargetId ? undefined : cameraTargetId;
  const hoveredRow = hoveredBrowserRow?.browserId === browsingId ? hoveredBrowserRow?.rowId : undefined;
  const hoveredNodeChildId = browsingNode && hoveredBrowserRow?.browserId === browsingNode.id ? hoveredBrowserRow.rowId : undefined;
  const selectedOwnerId = selection?.type === 'owner' ? selection.id : undefined;
  const ownerPage = selectedOwnerId && ownerPodPage?.ownerId === selectedOwnerId ? ownerPodPage.index : 0;
  const hoveredOwnerPodId = selectedOwnerId && hoveredBrowserRow?.browserId === selectedOwnerId ? hoveredBrowserRow.rowId : undefined;
  const selectedNamespaceName = selection?.type === 'namespace' ? selection.id : undefined;
  const namespacePage = selectedNamespaceName && (namespaceChildrenMode === 'all' ? namespaceNestedPage : namespaceChildPage)?.namespace === selectedNamespaceName
    ? (namespaceChildrenMode === 'all' ? namespaceNestedPage!.index : namespaceChildPage!.index) : 0;
  const hoveredNamespaceOwnerId = selectedNamespaceName && hoveredBrowserRow?.browserId === selectedNamespaceName ? hoveredBrowserRow.rowId : undefined;
  const hoveredOperationNamespace = hoveredOperationId ? (ownerById.get(hoveredOperationId)?.namespace ?? (namespaceByName.has(hoveredOperationId) ? hoveredOperationId : undefined)) : undefined;
  const nodeChildren = useMemo(() => {
    if (!browsingNode) return [];
    const mode = nodeChildrenMode === 'all' ? nodeBrowserMode : nodeChildrenMode;
    if (mode === 'namespaces') return [];
    if (mode === 'owners') {
      const podsByOwner = new Map(snapshot.podsForNode(browsingNode.name).filter(pod => pod.ownerId).map(pod => [pod.ownerId!, 0]));
      for (const pod of snapshot.podsForNode(browsingNode.name)) if (pod.ownerId) podsByOwner.set(pod.ownerId, (podsByOwner.get(pod.ownerId) ?? 0) + 1);
      return filterAndSort(snapshot.ownersForNode(browsingNode.name).filter(owner => !inventory || inventory.owners.has(owner.id)), nodeChildQuery, nodeChildSort,
        owner => owner.name, owner => `${owner.name} ${owner.namespace} ${owner.kind}`, owner => ({ count: podsByOwner.get(owner.id) ?? 0, kind: owner.kind })).map(owner => ({
        id: owner.id, name: owner.name, detail: `${owner.kind} · ${podsByOwner.get(owner.id) ?? 0} ${(podsByOwner.get(owner.id) ?? 0) === 1 ? 'pod' : 'pods'}`,
        color: categoricalColor(owner.id, ownerPalette),
      }));
    }
    return filterAndSort(snapshot.podsForNode(browsingNode.name).filter(pod => !inventory || inventory.pods.has(pod.id)), nodeChildQuery, nodeChildSort,
      pod => pod.name, pod => `${pod.name} ${pod.namespace} ${pod.node} ${pod.ip}`, pod => ({ node: pod.node })).map(pod => ({
      id: pod.id, name: pod.name, detail: `${pod.namespace} · ${pod.ip}`, color: categoricalColor(pod.id, podPalette),
    }));
  }, [browsingNode, nodeChildrenMode, nodeBrowserMode, snapshot, inventory, nodeChildQuery, nodeChildSort]);
  const activeNodeBrowserMode = nodeChildrenMode === 'all' ? nodeBrowserMode : nodeChildrenMode;
  const browserPage = Math.min(activeFloorPage?.index ?? 0, lastPage(
    activeNodeBrowserMode === 'namespaces' ? browserFloors.length : nodeChildren.length,
    nodeChildrenMode === 'namespaces' || nodeChildrenMode === 'all' ? nodeNamespacePageSize : nodeChildrenPageSize,
  ));
  const routes = [...map.routes, ...(map.focusedRoute ? [map.focusedRoute] : [])];
  const endpointRoles = new Set(map.highlights.values());

  const totalRate = cardFlows.reduce((total, flow) => total + flow.mbps, 0);
  const securedRate = cardFlows.reduce((total, flow) => total + (flow.tls ? flow.mbps : 0), 0);
  const securedTrafficPercent = totalRate > 0 ? securedRate / totalRate * 100 : null;
  const totalDrops = cardFlows.reduce((total, flow) => total + flow.drops, 0);
  const affected = cardFlows.filter(flow => flow.drops > 0).length;
  let flowRttSum = 0;
  let measuredFlows = 0;
  for (const { rttMs } of cardFlows) {
    if (rttMs === null) continue;
    flowRttSum += rttMs;
    measuredFlows++;
  }
  const averageFlowRtt = measuredFlows ? flowRttSum / measuredFlows : null;
  const dnsSummary = useMemo(() => summarizeDns(cardFlows), [cardFlows]);
  const tlsSummary = useMemo(() => summarizeTls(cardFlows), [cardFlows]);
  const resourceUsage = useMemo(() => {
    const scopedPods = inventory
      ? snapshot.pods.filter(pod => inventory.pods.has(pod.id) || (pod.ownerId != null && inventory.owners.has(pod.ownerId)))
      : snapshot.pods;
    const scopedNodes = inventory
      ? snapshot.nodes.filter(node => inventory.nodes.has(node.id))
      : snapshot.nodes;
    const podUsage = scopedPods.reduce((total, pod) => ({
      cpuCores: total.cpuCores + (pod.cpuCores ?? 0),
      memoryBytes: total.memoryBytes + (pod.memoryBytes ?? 0),
      cpuCount: total.cpuCount + (pod.cpuCores == null ? 0 : 1),
      memoryCount: total.memoryCount + (pod.memoryBytes == null ? 0 : 1),
    }), { cpuCores: 0, memoryBytes: 0, cpuCount: 0, memoryCount: 0 });
    if (podUsage.cpuCount || podUsage.memoryCount) return podUsage;
    return scopedNodes.reduce((total, node) => ({
      cpuCores: total.cpuCores + (node.cpuCores ?? 0),
      memoryBytes: total.memoryBytes + (node.memoryBytes ?? 0),
      cpuCount: total.cpuCount + (node.cpuCores == null ? 0 : 1),
      memoryCount: total.memoryCount + (node.memoryBytes == null ? 0 : 1),
    }), { cpuCores: 0, memoryBytes: 0, cpuCount: 0, memoryCount: 0 });
  }, [snapshot.nodes, snapshot.pods, inventory]);
  const health = snapshot.health;
  const healthyWorkloads = health ? health.workloads.filter(workload => workload.healthy).length : 0;
  const attentionItems = health ? health.unhealthyWorkloads + health.restartingPods + health.oomPods + health.storage.failed + health.services.withoutReadyEndpoints : 0;
  const apiServer = health?.controlPlane;
  const hasApiServerMetrics = Boolean(apiServer && [apiServer.apiRequestRate, apiServer.apiErrorRate, apiServer.apiLatencyMs]
    .some(value => value != null && Number.isFinite(value)));
  const ingress = cardFlows.reduce((total, flow) => total + (flowDirection(flow) === 'ingress' ? flow.mbps : 0), 0);
  const egress = cardFlows.reduce((total, flow) => total + (flowDirection(flow) === 'egress' ? flow.mbps : 0), 0);
  const hasObservedTraffic = cardFlows.length > 0;
  const hasExternalTraffic = ingress + egress > 0;
  const hasTlsObservations = cardFlows.some(flow => flow.tls);
  const selectedNamespace = namespaceByName.get(namespace);
  const ipCount = resources ? map.sites.filter(site => site.resource?.kind === 'ip').length : 0;
  const inventoryCount = resources ? map.sites.length - ipCount : map.sites.filter(site => !site.external).length;
  const emptyNamespaces = layout === 'namespaces'
    ? map.sites.filter(site => site.namespace && namespaceByName.get(site.namespace)?.pods === 0).length : 0;
  const { unit: inventoryUnit, icon: InventoryIcon } = layouts.find(scope => scope.id === layout)!;
  const summaryCardCount = 1 + Number(resourceUsage.cpuCount > 0) + Number(resourceUsage.memoryCount > 0) + Number(Boolean(health?.workloads.length)) + Number(Boolean(health && attentionItems > 0)) + Number(Boolean(health?.services.total)) + Number(Boolean(health?.storage.total)) + Number(Boolean(health?.policies.total)) + Number(Boolean(health?.operators?.total)) + Number(Boolean(health?.disruptionBudgets.total)) + Number(Boolean(health?.warningEvents)) + Number(Boolean(health?.dns)) + Number(hasApiServerMetrics) + Number(Boolean(health?.security.serviceAccounts)) + Number(Boolean(health?.imagePullFailures)) + Number(hasObservedTraffic) + Number(hasExternalTraffic) + Number(hasObservedTraffic) + Number(measuredFlows > 0) + Number(dnsSummary.count > 0) + Number(hasTlsObservations);

  const groupId = browsedGroup?.id;
  const nodeId = browsingNode?.id;
  useEffect(() => {
    if (dataSource !== 'kubernetes' || refreshInterval <= 0) return;
    const timer = window.setInterval(() => onRegenerate(), refreshInterval);
    return () => window.clearInterval(timer);
  }, [dataSource, onRegenerate, refreshInterval]);
  useLayoutEffect(() => {
    if (flowsPanel.current) flowsPanel.current.scrollTop = 0;
  }, [filters, groupId, layout, metric, nodeId, selection, trafficScope, trafficFilter]);
  useLayoutEffect(() => {
    const panel = flowsPanel.current;
    if (!panel) return;

    const fitFlowRows = () => {
      const rows = getComputedStyle(panel).overflowY === 'auto' ? Math.ceil(panel.clientHeight / minFlowRowHeight) : pageSize;
      setViewportFlowLimit(Math.max(pageSize, rows));
    };

    fitFlowRows();
    const observer = new ResizeObserver(fitFlowRows);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  function applyFilters(next: FilterOption[]) {
    setFilters(next);
    setBrowsedGroupId(undefined);
    setBrowserFocus(undefined);
    setHoveredBrowserRow(undefined);
    setCameraResetTargetId(undefined);
    // Filtering changes the visible inventory, but should not discard the
    // item the user is inspecting. The selection remains useful as context
    // while the filtered map and details update around it.
    setPodDirection('both');
    setFlowLimit(pageSize);
    const node = next.find(filter => filter.kind === 'node' && isInventoryFilter(filter));
    setFloorPage(node ? { nodeId: node.id, index: 0 } : null);
    // A selected item owns the current camera framing. Updating the inventory
    // should re-render its contents without remounting the Canvas, otherwise
    // the selection flight animation runs again for every filter change.
    if (!selection) setViewRevision(value => value + 1);
  }

  function selectMetric(next: Metric) {
    setMetric(next);
    setTrafficFilter(defaultTrafficFilter(next));
    setFlowLimit(pageSize);
    if (dnsMode !== (next === 'dns') || tlsMode !== (next === 'tls')) {
      setSelection(null);
      setCameraResetTargetId(undefined);
    }
  }

  function selectTrafficScope(next: TrafficScope) {
    if (next === trafficScope) return;
    setTrafficScope(next);
    setSelection(null);
    setFlowLimit(pageSize);
  }

  function selectMetricFromSummary(next: Metric, scope?: TrafficScope) {
    if (scope !== undefined) selectTrafficScope(scope);
    selectMetric(next);
    const controls = flowMetricControls.current;
    if (controls && controls.getBoundingClientRect().bottom > window.innerHeight) {
      controls.scrollIntoView({ block: 'start' });
    }
  }

  function addFilter(option: FilterOption) {
    const key = filterKey(option);
    const existing = filters.find(filter => filterKey(filter) === key);
    if (existing?.kind === option.kind && existing.id === option.id) return;
    applyFilters([...filters.filter(filter => filterKey(filter) !== key), option]);
  }

  function pickFilter(option: FilterOption) {
    addFilter(option);
    if (option.kind === 'owner' && !resources) setSelection({ type: 'owner', id: option.id });
    if (option.kind === 'ip') {
      const peer = snapshot.externals.find(peer => peer.ip === option.id);
      if (peer) setSelection({ type: 'peer', id: peer.id });
    }
  }

  function filterNamespace(name: string) {
    const entry = namespaceByName.get(name);
    if (!entry) return;
    const compatible = filters.filter(filter => !isInventoryFilter(filter) || filter.kind === 'node' ||
      (filter.kind === 'owner' && ownerById.get(filter.id)?.namespace === name));
    applyFilters([...compatible, { kind: 'namespace', id: name, name, detail: '' }]);
  }

  function browseNamespace(name: string, sourceId?: string) {
    if (!namespaceByName.has(name)) return;
    const sameSelection = selection?.type === 'namespace' && selection.id === name;
    const sameFocus = !sourceId || browserFocus?.id === sourceId;
    if (sameSelection && sameFocus) {
      setSelection(null);
      setBrowserFocus(undefined);
      setHoveredBrowserRow(undefined);
      return;
    }
    setBrowsedGroupId(undefined);
    setNamespaceContentQuery('');
    setNamespaceContentSort('name');
    setSelectedNamespaceNode(sourceId);
    if (layout === 'nodes' && sourceId) setFloorPage(null);
    setNamespaceChildPage({ namespace: name, index: 0 });
    setNamespaceNestedPage({ namespace: name, index: 0 });
    if (layout === 'nodes' && sourceId) focusBrowser(sourceId);
    else setBrowserFocus(undefined);
    setHoveredBrowserRow(undefined);
    setSelection({ type: 'namespace', id: name });
  }

  function filterToGroup(group: SiteGroup) {
    if (group.ownerId) {
      const owner = ownerById.get(group.ownerId);
      if (!owner) return;
      const compatible = filters.filter(filter => !isInventoryFilter(filter) || filter.kind === 'node' ||
        (filter.kind === 'namespace' && filter.id === group.namespace));
      applyFilters([...compatible, ownerOption(owner)]);
    } else {
      const options: FilterOption[] = [];
      if (group.scope === 'node' || group.scope === 'node-namespace') {
        const node = group.nodeId ? nodeById.get(group.nodeId) : undefined;
        if (node) options.push(nodeOption(node));
      }
      if (group.scope === 'namespace' || group.scope === 'node-namespace') {
        options.push({ kind: 'namespace', id: group.namespace, name: group.namespace, detail: '' });
      }
      if (options.length) applyFilters([...filters.filter(filter => !isInventoryFilter(filter)), ...options]);
    }
    browseGroup(group.id);
  }

  function regenerate() {
    onRegenerate();
    applyFilters([]);
    resetLocalListState();
    // A new mock snapshot is a new cluster view. Clear transient selection and
    // paging state so stale item ids cannot suppress the overview previews.
    setSelection(null);
    setFloorPage(null);
    setNodeNestedPage(0);
    setNamespaceNestedPage(null);
    setNamespaceChildPage(null);
    setViewRevision(value => value + 1);
    setTrafficScope('all');
    setTrafficFilter(defaultTrafficFilter('traffic'));
    setSearchRevision(value => value + 1);
  }

  function resetInventoryView() {
    applyFilters([]);
    resetLocalListState();
    setMetric('traffic');
    setTrafficScope('all');
    setTrafficFilter(defaultTrafficFilter('traffic'));
    setSelection(null);
    setBrowsedGroupId(undefined);
    setBrowserFocus(undefined);
    setHoveredBrowserRow(undefined);
    setFloorPage(null);
    setCameraResetTargetId(undefined);
    setSearchRevision(value => value + 1);
    setViewRevision(value => value + 1);
  }

  function selectOperationItem(id: string) {
    setHoveredOperationId(undefined);
    const owner = ownerById.get(id) ?? snapshot.owners.find(candidate => candidate.name === id);
    if (owner) { selectOwner(owner.id); return; }
    if (namespaceByName.has(id)) browseNamespace(id);
  }
  function hoverOperationItem(id: string, over: boolean) {
    const owner = ownerById.get(id) ?? snapshot.owners.find(candidate => candidate.name === id);
    const target = owner?.id ?? id;
    setHoveredOperationId(current => over ? target : current === target ? undefined : current);
  }

  function resetLocalListState() {
    setFlowQuery('');
    setFlowSort('count-desc');
    setNodeNamespaceQuery('');
    setNodeNamespaceSort('count-desc');
    setNodeChildQuery('');
    setNodeChildSort('name');
    setNamespaceContentQuery('');
    setNamespaceContentSort('name');
    setOwnerPodQuery('');
    setOwnerPodSort('name');
    setGroupMemberQuery('');
    setGroupMemberSort('name');
  }

  function selectLayout(next: Layout) {
    if (next === layout) return;
    setLayout(next);
    setBrowsedGroupId(undefined);
    setBrowserFocus(undefined);
    setHoveredBrowserRow(undefined);
    if (next === 'resources' || resources) {
      setSelection(current => current?.type === 'route' ? { type: 'flow', id: current.flow.id } :
        current?.type === 'owner' || current?.type === 'peer' ? null : current);
    }
  }

  function selectFlow(id: string) {
    setBrowserFocus(undefined);
    setCameraResetTargetId(undefined);
    if (id === cameraResetTargetId && id === focusedFlow?.id) return;
    setSelection(current => current?.type === 'flow' && current.id === id ? null : { type: 'flow', id });
  }

  function selectOwner(id: string, parentId?: string) {
    const sameSelection = selection?.type === 'owner' && selection.id === id;
    const sameFocus = layout === 'owners' && browserFocus?.id === id;
    setCameraResetTargetId(undefined);
    setOwnerPodQuery('');
    setOwnerPodSort('name');
    if (sameSelection && sameFocus) {
      setSelection(null);
      setBrowserFocus(undefined);
      setHoveredBrowserRow(undefined);
      return;
    }
    if (layout === 'owners') focusBrowser(id);
    else if (layout === 'nodes') {
      const parentNode = parentId ? snapshot.nodeById.get(parentId) : undefined;
      const placement = parentNode ? snapshot.placementsFor(id).find(item => item.nodeId === parentNode.id) : snapshot.placementsFor(id)[0];
      if (placement) {
        setFloorPage({ nodeId: placement.nodeId, index: 0 });
        focusBrowser(placement.nodeId);
      }
    } else if (layout === 'namespaces' && parentId) focusBrowser(parentId);
    else setBrowserFocus(undefined);
    setOwnerPodPage(current => current?.ownerId === id ? current : { ownerId: id, index: 0 });
    setSelection({ type: 'owner', id });
  }

  const stepOwnerPods = useCallback((ownerId: string, direction: NamespaceDirection) => {
    const count = snapshot.podsForOwner(ownerId).length;
    const last = lastPage(count, ownerChildrenPageSize);
    setOwnerPodPage(current => {
      const index = Math.max(0, Math.min(last, (current?.ownerId === ownerId ? current.index : 0) + direction));
      return current?.ownerId === ownerId && current.index === index ? current : { ownerId, index };
    });
  }, [snapshot, ownerChildrenPageSize]);

  const stepNamespaceChildren = useCallback((namespaceName: string, direction: NamespaceDirection) => {
    const count = namespaceChildrenMode === 'resources'
      ? snapshot.podsForNamespace(namespaceName).length
      : snapshot.namespaceChildrenCount(namespaceName);
    const last = lastPage(count, namespaceChildrenPageSize);
    const updatePage = namespaceChildrenMode === 'all' ? setNamespaceNestedPage : setNamespaceChildPage;
    updatePage(current => {
      const index = Math.max(0, Math.min(last, (current?.namespace === namespaceName ? current.index : 0) + direction));
      return current?.namespace === namespaceName && current.index === index ? current : { namespace: namespaceName, index };
    });
  }, [snapshot, namespaceChildrenMode, namespaceChildrenPageSize]);

  function selectPeer(id: string) {
    setBrowserFocus(undefined);
    setCameraResetTargetId(undefined);
    if (layout === 'nodes') setFloorPage(null);
    setSelection(current => current?.type === 'peer' && current.id === id ? null : { type: 'peer', id });
  }

  function selectPod(id: string, parentId?: string) {
    const pod = podById.get(id);
    if (!pod) return;
    if (layout === 'nodes') {
      const node = parentId ? nodeById.get(parentId) : nodeById.get(pod.node);
      if (node) {
        setFloorPage({ nodeId: node.id, index: 0 });
        focusBrowser(node.id);
      }
    } else if (layout === 'namespaces' && parentId) focusBrowser(parentId);
    else setBrowserFocus(undefined);
    setCameraResetTargetId(undefined);
    setSelection(current => current?.type === 'pod' && current.id === id ? null : { type: 'pod', id });
  }

  function filterPod(id: string) {
    const pod = podById.get(id);
    if (pod) addFilter(podOption(pod));
  }

  function clearPod() {
    if (selection?.type === 'pod') setSelection(null);
    else applyFilters(filters.filter(filter => filter.kind !== 'pod' || filter.side));
  }

  function selectRoute(id: string) {
    setBrowserFocus(undefined);
    setCameraResetTargetId(undefined);
    if (id === map.focusedRoute?.id || id === selectedLink?.route.id) {
      if (cameraResetTargetId !== focusedFlow?.id) setSelection(null);
      return;
    }
    const route = map.routes.find(candidate => candidate.id === id);
    if (route) setSelection({ type: 'route', route, flow: [...route.flows].sort(compareFlows(metric))[0] });
  }

  function focusBrowser(id: string) {
    setCameraResetTargetId(undefined);
    setBrowserFocus(current => ({ id, revision: (current?.revision ?? 0) + 1 }));
    setHoveredBrowserRow(undefined);
  }

  function browseGroup(id: string) {
    setGroupMemberQuery('');
    setGroupMemberSort('name');
    setBrowsedGroupId(id);
    focusBrowser(id);
  }

  function browseNode(nodeId: string) {
    setNodeNamespaceQuery('');
    setNodeNamespaceSort('count-desc');
    setNodeChildQuery('');
    setNodeChildSort('name');
    setBrowsedGroupId(undefined);
    focusBrowser(nodeId);
    setSelection(null);
    setFloorPage(current => current?.nodeId === nodeId ? current : { nodeId, index: 0 });
    setNodeNestedPage(0);
  }

  function nodeChildrenPageCount(nodeId: string) {
    const node = nodeById.get(nodeId);
    if (!node || nodeChildrenMode === 'namespaces' || nodeChildrenMode === 'all') return Math.ceil(floorsForNode(nodeId).length / nodeNamespacePageSize);
    if (nodeChildrenMode === 'resources') return Math.ceil(snapshot.podsForNode(node.name).length / nodeChildrenPageSize);
    const owners = new Set(snapshot.podsForNode(node.name).filter(pod => pod.ownerId).map(pod => pod.ownerId));
    return Math.ceil(owners.size / nodeChildrenPageSize);
  }

  function hoverBrowserRow(browserId: string, rowId: string, over: boolean) {
    setHoveredBrowserRow(current => over ? { browserId, rowId } :
      current?.browserId === browserId && current.rowId === rowId ? undefined : current);
  }

  const scrollGroup = useCallback((delta: number) => {
    const list = groupList.current;
    if (!list || list.scrollHeight <= list.clientHeight) return false;
    list.scrollTop += delta;
    return true;
  }, []);

  const stepFloor = useCallback((nodeId: string, direction: NamespaceDirection) => {
    const last = nodeChildrenPageCount(nodeId) - 1;
    setFloorPage(current => {
      const index = Math.max(0, Math.min(last, (current?.nodeId === nodeId ? current.index : 0) + direction));
      return current?.nodeId === nodeId && current.index === index ? current : { nodeId, index };
    });
  }, [floorsForNode, nodeChildrenMode, snapshot, nodeById, nodeNamespacePageSize, nodeChildrenPageSize]);

  return (
    <>
      <header className={`topbar${embedded ? ' topbar-embedded' : ''}`}>
        <div className="topbar-content">
          {!embedded && <div className="brand"><span className="brand-icon"><Network size={20} /></span> Cluster Topology</div>}
          <div className="refresh-controls">
            <button className="dataset" type="button" onClick={regenerate}
              title={dataSource === 'mock' ? 'Generate a new mock snapshot' : connectionError ??
                `Refresh Kubernetes inventory${capabilities?.metricsApi ? ` · metrics.k8s.io/${capabilities.metricsApiVersion}` : ' · metrics API unavailable'}${capabilities?.prometheusApi ? ` · Prometheus${capabilities.netobserv ? ' · NetObserv' : ''}` : ''}`}>
              <RefreshCw size={13} aria-hidden="true" /> {dataSourceLabel(dataSource)}
            </button>
            {refreshInterval === 0 ? <label className="refresh-rate time-range-control">
              <Clock3 size={13} aria-hidden="true" /><span>Window</span>
              <select aria-label="Global time range" value={timeRange} onChange={event => { setTimeRange(event.target.value); if (dataSource !== 'mock') onRegenerate(); }}>
                <option value="live">Live</option><option value="5m">5 min</option><option value="15m">15 min</option><option value="1h">1 hour</option><option value="6h">6 hours</option><option value="24h">24 hours</option>
              </select>
            </label> : <span className="auto-refresh-status" title="Automatic refresh is active; the query window is managed by the refresh cycle"><RefreshCw size={12} aria-hidden="true" /> Auto {refreshInterval < 60_000 ? `${refreshInterval / 1000}s` : refreshInterval < 3_600_000 ? `${refreshInterval / 60_000}m` : `${refreshInterval / 3_600_000}h`}</span>}
            <label className="refresh-rate">
              <span>Refresh</span>
              <select aria-label="Automatic data refresh" value={refreshInterval} disabled={dataSource === 'mock'} onChange={event => setRefreshInterval(Number(event.target.value))}>
                <option value={0}>None</option>
                <option value={15_000}>15s</option>
                <option value={30_000}>30s</option>
                <option value={60_000}>1m</option>
                <option value={300_000}>5m</option>
                <option value={900_000}>15m</option>
              </select>
            </label>
            {loading && dataSource !== 'mock' && <span className="refreshing-status" role="status"><RefreshCw size={11} /> Refreshing…</span>}
            <button className="dataset settings-button" type="button" aria-label="Open data source settings" title="Configure data sources and inspect queries" onClick={() => setShowDataSourceSettings(true)}>
              <Settings2 size={14} aria-hidden="true" /> <span>Sources</span>
            </button>
          </div>
        </div>
      </header>

      <DataSourceSettings open={showDataSourceSettings} onClose={() => setShowDataSourceSettings(false)} dataSource={dataSource}
        sourceSettings={sourceSettings} kubernetesAvailable={kubernetesAvailable} capabilities={capabilities}
        onApply={onApplyDataSourceSettings} />

      {connectionError && <div className="data-source-error" role="alert">{connectionError}. Showing the last available snapshot.</div>}

      <main>
        <div className="workspace">
          <section className={`summary-block${summaryCardCount <= 5 ? ' summary-block-compact' : ''}`} aria-label="Cluster and traffic summary">
          <button className="summary-toggle" type="button" aria-expanded={!summaryCollapsed} onClick={() => setSummaryCollapsed(value => !value)}>
            <span>Metrics</span>{summaryCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
          <div className={`summary${summaryCollapsed ? ' summary-collapsed' : ''}`}>
            <div className="inventory-primary">
            <button className="stat inventory-reset" type="button" onClick={resetInventoryView}
              title="Reset filters and return to the full cluster view">
              <span className="stat-icon"><InventoryIcon size={19} /></span><span className="stat-content">
              <span>{inventory ? 'Visible inventory' : 'Cluster inventory'}</span>
              <span className="inventory-stat-grid">
                <span><strong>{snapshot.nodes.length}</strong><small>Nodes</small></span>
                <span><strong>{snapshot.namespaces.length}</strong><small>Namespaces</small></span>
                <span><strong>{snapshot.owners.length}</strong><small>Owners</small></span>
                <span><strong>{snapshot.pods.length}</strong><small>Pods</small></span>
                <span><strong>{health?.services.total ?? '—'}</strong><small>Services</small></span>
                <span><strong>{health?.storage.total ? `${health.storage.bound}/${health.storage.total}` : '—'}</strong><small>Storage bound</small></span>
              </span>
              {resources && <small>{`${ipCount} ${ipCount === 1 ? 'IP address' : 'IP addresses'}`}</small>}
              {health && <small>{health.unhealthyWorkloads + health.restartingPods} attention items</small>}
              </span>
            </button>
            </div>
            <div className="metric-categories">
            {(resourceUsage.cpuCount > 0 || resourceUsage.memoryCount > 0 || Boolean(health?.efficiency.podsWithRequests)) && <MetricCategory id="resources" label="Resources" collapsed={Boolean(collapsedMetricCategories.resources)} onToggle={() => toggleMetricCategory('resources')}>
            {resourceUsage.cpuCount > 0 && <MetricCard icon={Cpu} iconClassName="latency-icon" label="CPU usage"
              value={resourceUsage.cpuCount ? formatCpu(resourceUsage.cpuCores) : 'Unavailable'}
              detail={resourceUsage.cpuCount ? `${resourceUsage.cpuCount} resources measured` : 'No CPU usage metrics available'}
              title="Current CPU usage from metrics.k8s.io or Prometheus" onClick={() => {}} />}
            {resourceUsage.memoryCount > 0 && <MetricCard icon={MemoryStick} iconClassName="dns-icon" label="Memory usage"
              value={resourceUsage.memoryCount ? formatBytes(resourceUsage.memoryBytes) : 'Unavailable'}
              detail={resourceUsage.memoryCount ? `${resourceUsage.memoryCount} resources measured` : 'No memory usage metrics available'}
              title="Current memory usage from metrics.k8s.io or Prometheus" onClick={() => {}} />}
            {health && health.efficiency.podsWithRequests > 0 && <MetricCard icon={Cpu} iconClassName="latency-icon" label="Resource efficiency"
              value={`${health.efficiency.podsWithRequests}/${health.podCount}`} detail={`${health.efficiency.overProvisionedPods} running without requests`}
              title="Workloads with declared resource requests" onClick={() => {}} />}
            {health?.storage.total ? <MetricCard icon={Server} iconClassName="storage-icon" label="Storage"
              value={`${health.storage.bound}/${health.storage.total} bound`} detail={health.storage.failed ? `${health.storage.failed} failed · ${health.storage.pending} pending` : `${health.storage.pending} pending`}
              title="Persistent volume claim health" onClick={() => {}} /> : null}
            </MetricCategory>}
            <MetricCategory id="health" label="Cluster health" collapsed={Boolean(collapsedMetricCategories.health)} onToggle={() => toggleMetricCategory('health')}>
            {health && <MetricCard icon={Check} iconClassName="healthy-icon" label="Pod readiness"
              value={`${Math.max(0, health.podCount - health.notReadyPods)}/${health.podCount}`} detail={`${health.notReadyPods} not ready · ${health.application.pendingPods} pending`}
              title="Ready, pending and failed pod health" onClick={() => {}} />}
            {health?.workloads.length ? <MetricCard icon={Check} iconClassName="healthy-icon" label="Workload health"
              value={`${healthyWorkloads}/${health.workloads.length}`} detail={health.unhealthyWorkloads ? `${health.unhealthyWorkloads} need attention` : `${health.jobs.total} jobs · ${health.autoscaling.total} HPA`}
              title="Ready and available workload replicas" onClick={() => {}} /> : null}
            {health && attentionItems > 0 && <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="Attention"
              value={formatCompactNumber(attentionItems)} detail={`${health.restartingPods} restarting · ${health.oomPods} OOM · ${health.services.withoutReadyEndpoints} services without endpoints`}
              title="Workloads, services and storage requiring attention" onClick={() => {}} />}
            {health && (health.restartingPods > 0 || health.oomPods > 0) && <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="Pod restarts"
              value={formatCompactNumber(health.restartingPods)} detail={`${health.oomPods} pods with OOM kills`}
              title="Pods with restarts and OOM kills" onClick={() => {}} />}
            </MetricCategory>
            <MetricCategory id="application" label="Application" collapsed={Boolean(collapsedMetricCategories.application)} onToggle={() => toggleMetricCategory('application')}>
            {health?.services.total ? <MetricCard icon={Network} iconClassName="boundary-icon" label="Service exposure"
              value={`${health.services.external} external`} detail={`${health.services.total} services · ${health.routes.total} routes · ${health.routes.tls} TLS`}
              title="Service and endpoint exposure" onClick={() => {}} /> : null}
            {health?.services.total ? <MetricCard icon={Network} iconClassName="healthy-icon" label="Service endpoints"
              value={`${health.services.total - health.services.withoutReadyEndpoints}/${health.services.total}`} detail={`${health.services.withoutReadyEndpoints} without ready endpoints`}
              title="Services with ready endpoints" onClick={() => {}} /> : null}
            {health?.application.servicesTotal ? <MetricCard icon={Activity} iconClassName="healthy-icon" label="Application availability"
              value={`${health.application.servicesHealthy}/${health.application.servicesTotal}`} detail={`${health.application.pendingPods} pending · ${health.application.failedPods} failed pods`}
              title="Services with ready endpoints and pod lifecycle state" onClick={() => {}} /> : null}
            </MetricCategory>
            <MetricCategory id="security" label="Security & policy" collapsed={Boolean(collapsedMetricCategories.security)} onToggle={() => toggleMetricCategory('security')}>
            {health?.policies.total ? <MetricCard icon={ShieldCheck} iconClassName="policy-icon" label="Policy coverage"
              value={`${health.policies.protectedNamespaces}/${health.policies.namespaces}`} detail={`${health.policies.defaultDenyNamespaces ?? 0} default-deny · ${health.policies.unusedPolicies ?? 0} unused`}
              title="Namespaces covered by NetworkPolicies" onClick={() => {}} /> : null}
            {health?.policies.total ? <MetricCard icon={ShieldCheck} iconClassName="policy-icon" label="Policy gaps"
              value={`${health.policies.namespacesWithoutPolicy ?? 0} namespaces`} detail={`${health.policies.defaultDenyIngressNamespaces ?? 0} ingress · ${health.policies.defaultDenyEgressNamespaces ?? 0} egress default-deny`}
              title="Namespaces without policy coverage" onClick={() => {}} /> : null}
            {health?.operators?.total ? <MetricCard icon={Activity} iconClassName="operator-icon" label="Platform health"
              value={health.operators.degraded || health.operators.unavailable ? 'Attention' : 'Healthy'} detail={`${health.operators.degraded} degraded · ${health.operators.unavailable} unavailable`}
              title="OpenShift ClusterOperator health" onClick={() => {}} /> : null}
            {health?.disruptionBudgets.total ? <MetricCard icon={ShieldCheck} iconClassName="policy-icon" label="Resilience"
              value={`${health.disruptionBudgets.total - health.disruptionBudgets.atRisk}/${health.disruptionBudgets.total}`} detail={`${health.disruptionBudgets.atRisk} budgets at risk`}
              title="PodDisruptionBudget availability" onClick={() => {}} /> : null}
            {health?.warningEvents ? <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="Recent incidents"
              value={formatCompactNumber(health.warningEvents)} detail={`${health.recentWarnings.length} warning events available`}
              title="Recent Kubernetes warning events" onClick={() => {}} /> : null}
            {hasApiServerMetrics && apiServer && <MetricCard icon={Gauge} iconClassName="latency-icon" label="API server"
              value={apiServer.apiLatencyMs != null ? `p95 ${formatMilliseconds(apiServer.apiLatencyMs)}` : apiServer.apiRequestRate != null ? `${formatCompactNumber(apiServer.apiRequestRate)} req/s` : `${formatCompactNumber(apiServer.apiErrorRate ?? 0)} errors/s`}
              detail={[apiServer.apiRequestRate != null && `${formatCompactNumber(apiServer.apiRequestRate)} req/s`, apiServer.apiErrorRate != null && `${formatCompactNumber(apiServer.apiErrorRate)} errors/s`].filter(Boolean).join(' · ') || 'API telemetry'}
              title="Kubernetes API request rate, errors and p95 latency" onClick={() => {}} />}
            {health?.security.serviceAccounts ? <MetricCard icon={ShieldCheck} iconClassName="policy-icon" label="Security posture"
              value={`${health.security.serviceAccounts} identities`} detail={`${health.security.roleBindings} role bindings · ${health.security.sccs ?? 0} SCCs`}
              title="Service accounts and authorization bindings" onClick={() => {}} /> : null}
            {health?.imagePullFailures ? <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="Image failures"
              value={formatCompactNumber(health.imagePullFailures)} detail="Pods unable to pull images"
              title="ImagePullBackOff and image errors" onClick={() => {}} /> : null}
            {health?.storageDetails?.capacityBytes ? <MetricCard icon={Server} iconClassName="storage-icon" label="Storage capacity"
              value={`${formatBytes(health.storageDetails.usedBytes ?? 0)} / ${formatBytes(health.storageDetails.capacityBytes)}`} detail={`${health.storageDetails.growthBytesPerDay == null ? 'Growth unavailable' : `${formatBytes(health.storageDetails.growthBytesPerDay)}/day`} · backup ${health.storageDetails.backupAgeHours ?? '—'}h`}
              title="Storage usage, growth and backup freshness" onClick={() => {}} /> : null}
            {hasApiServerMetrics && apiServer?.apiErrorRate != null && <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="API errors"
              value={`${formatCompactNumber(apiServer.apiErrorRate)}/s`} detail="Kubernetes API 5xx responses"
              title="Kubernetes API server error rate" onClick={() => {}} />}
            </MetricCategory>
            <MetricCategory id="network" label="Network" collapsed={Boolean(collapsedMetricCategories.network)} onToggle={() => toggleMetricCategory('network')}>
            {health?.dns && <MetricCard icon={Search} iconClassName="dns-icon" label="Cluster DNS"
              value={health.dns.errorRate == null ? 'Measured' : `${(health.dns.errorRate * 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}% errors`}
              detail={health.dns.requests == null ? 'CoreDNS metrics' : `${formatCompactNumber(health.dns.requests)} req/s`}
              title="CoreDNS request and error rate" onClick={() => selectMetricFromSummary('dns')} />}
            {hasObservedTraffic && <MetricCard icon={ArrowDownUp} iconClassName="traffic-icon" label="Observed traffic" value={formatRate(totalRate)}
              detail={`${cardFlows.length} directed flows`} active={metric === 'traffic'} title="Show all traffic"
              onClick={() => selectMetricFromSummary('traffic', 'all')} />}
            {hasExternalTraffic && <MetricCard icon={Network} iconClassName="boundary-icon" label="External traffic" value={formatRate(ingress + egress)}
              detail={<><span>In {formatRate(ingress)}</span> · <span>Out {formatRate(egress)}</span></>} title="Show ingress and egress flows"
              onClick={() => selectMetricFromSummary('traffic', 'external')} />}
            {hasObservedTraffic && <MetricCard icon={TriangleAlert} iconClassName="drop-icon" label="Packet drops" value={formatPacketsPerSecond(totalDrops)}
              detail={`${affected} affected ${affected === 1 ? 'flow' : 'flows'}`} active={metric === 'drops'} title="Show packet drops"
              onClick={() => selectMetricFromSummary('drops')} />}
            {measuredFlows > 0 && <MetricCard icon={Gauge} iconClassName="latency-icon" label="TCP latency"
              value={averageFlowRtt === null ? 'Unavailable' : formatMilliseconds(averageFlowRtt)}
              detail={measuredFlows ? `Avg. flow p95 · ${measuredFlows} ${measuredFlows === 1 ? 'flow' : 'flows'}` : 'No RTT measurements'}
              active={metric === 'latency'} title="Show TCP latency. Average of measured per-flow p95 RTT values."
              onClick={() => selectMetricFromSummary('latency')} />}
            {dnsSummary.count > 0 && <MetricCard icon={Search} iconClassName="dns-icon" label="DNS p95 latency"
              value={dnsSummary.p95Ms === null ? 'Unavailable' : formatMilliseconds(dnsSummary.p95Ms)}
              detail={dnsSummary.count ? dnsResponseSummary(dnsSummary) : 'No DNS flows'} active={dnsMode}
              title="Show DNS flows" onClick={() => selectMetricFromSummary('dns')} />}
            {hasTlsObservations && <MetricCard icon={ShieldCheck} iconClassName="tls-icon" label="Secured traffic"
              value={securedTrafficPercent === null ? 'Unavailable' : `${securedTrafficPercent.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`}
              detail={tlsSummary.versions.length > 0 ? tlsSummary.versions.join(' · ') : 'TLS observed'}
              active={tlsMode} title="Show traffic with TLS observations" onClick={() => selectMetricFromSummary('tls')} />}
            {health?.freshness && <MetricCard icon={Clock3} iconClassName="latency-icon" label="Data freshness"
              value="Current" detail={Object.entries(health.freshness).filter(([, value]) => value).map(([source, value]) => `${source} ${Math.max(0, Math.round((Date.now() - new Date(value as string).getTime()) / 1000))}s`).join(' · ')}
              title="Age of the latest data from each source" onClick={() => {}} />}
            </MetricCategory>
            </div>
          </div>
          </section>
          <TopologySearch key={searchRevision} snapshot={snapshot} filters={filters} onPick={pickFilter}
            onRemove={option => applyFilters(filters.filter(filter => filter !== option))} onClear={() => applyFilters([])}
            trafficScope={trafficScope} onTrafficScope={selectTrafficScope} hasTraffic={hasNetworkMetrics} compact={summaryCardCount <= 5} />

          <section className="topology-panel" aria-label="Network topology">
            <div className="topology-toolbar">
              <span className="site-grouping toolbar-scope-label">Scope</span>
              <div className="layout-controls" role="group" aria-label="Topology scope">
                {layouts.map(({ id, name, icon: Icon }) => (
                  <button key={id} type="button" aria-pressed={layout === id} onClick={() => selectLayout(id)}>
                    <Icon size={15} /> {name}
                  </button>
                ))}
              </div>
              <div className="topology-toolbar-options">
              <div className="topology-toolbar-selects">
              {(resources || layout === 'owners' || layout === 'nodes') && (
                <label className="site-grouping">Group by
                  <select value={grouping} onChange={event => {
                    const next = event.target.value as SiteGrouping;
                    if (resources) setResourceGrouping(next);
                    else if (layout === 'owners') setOwnerGrouping(next === 'namespace' || next === 'node' || next === 'node-namespace' ? next : 'none');
                    else setNodeGrouping(next === 'region' || next === 'zone' || next === 'region-zone' ? next : 'none');
                    setBrowsedGroupId(undefined);
                    setBrowserFocus(undefined);
                    setHoveredBrowserRow(undefined);
                  }}>
                    <option value="none">None</option>
                    {layout === 'nodes' && <><option value="region">Region</option><option value="zone">Zone</option><option value="region-zone">Region and zone</option></>}
                    {layout !== 'nodes' && <><option value="node">Node</option>
                    <option value="namespace">Namespace</option>
                    {layout === 'owners' && <option value="node-namespace">Node and namespace</option>}</>}
                    {resources && <><option value="owner">Owner</option><option value="node-namespace">Node and namespace</option><option value="namespace-owner">Namespace and owner</option><option value="node-namespace-owner">Node, namespace and owner</option></>}
                  </select>
                </label>
              )}
              {layout === 'nodes' && <label className="site-grouping">Children:
                <select value={nodeChildrenMode} onChange={event => setNodeChildrenMode(event.target.value as NodeChildMode)}>
                  <option value="all">All</option>{namespace === 'all' && <option value="namespaces">Namespaces</option>}<option value="owners">Owners</option><option value="resources">Resources</option>
                </select>
                <select aria-label="Children page size" style={{ width: pageSizeControlWidth(nodeChildrenMode === 'namespaces' || nodeChildrenMode === 'all' ? nodeNamespacePageSizeSetting : nodeChildrenPageSizeSetting) }} value={nodeChildrenMode === 'namespaces' || nodeChildrenMode === 'all' ? nodeNamespacePageSizeSetting : nodeChildrenPageSizeSetting} onChange={event => {
                  const value = Number(event.target.value);
                  setSharedPageSize(value);
                  setFloorPage(current => current ? { ...current, index: 0 } : current);
                }}>
                  <option value={smartPageSize}>Smart</option>
                  {childPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>}
              {layout === 'namespaces' && <label className="site-grouping">Children:
                <select value={namespaceChildrenMode} onChange={event => setNamespaceChildrenMode(event.target.value as 'all' | 'owners' | 'resources')}>
                  <option value="all">All</option><option value="owners">Owners</option><option value="resources">Resources</option>
                </select>
                <select aria-label="Namespace children page size" style={{ width: pageSizeControlWidth(namespaceChildrenPageSizeSetting) }} value={namespaceChildrenPageSizeSetting} onChange={event => {
                  setSharedPageSize(Number(event.target.value));
                  setNamespaceChildPage(current => current ? { ...current, index: 0 } : current);
                }}>
                  <option value={smartPageSize}>Smart</option>
                  {childPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>}
              {layout === 'owners' && <label className="site-grouping">Pods per owner:
                <select aria-label="Owner children page size" style={{ width: pageSizeControlWidth(ownerChildrenPageSizeSetting) }} value={ownerChildrenPageSizeSetting} onChange={event => {
                  setSharedPageSize(Number(event.target.value));
                }}>
                  <option value={smartPageSize}>Smart</option>
                  {childPageSizes.map(size => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>}
              </div>
              <button className="icon-button preview-toggle" type="button" aria-label={showChildPreviews ? 'Hide child previews' : 'Show child previews'}
                aria-pressed={showChildPreviews} title={showChildPreviews ? 'Hide child previews' : 'Show child previews'}
                onClick={() => setShowChildPreviews(value => !value)}>
                {showChildPreviews ? <Eye size={17} /> : <EyeOff size={17} />}
              </button>
              </div>
            </div>
            <div className="scene">
              <Scene snapshot={snapshot} inventory={inventory} layout={layout} metric={metric} sites={map.sites} siteGroups={map.siteGroups} routes={routes}
                width={map.width} depth={map.depth} centerZ={map.centerZ} boundaryZ={map.boundaryZ} running={running}
                namespace={mapNamespace} activeOwners={activeOwners} selectedRoute={map.focusedRoute?.id ?? null}
                focusRoute={focusId === focusedFlow?.id ? map.focusedRoute : undefined}
                focusSiteId={focusId !== focusedFlow?.id && focusId !== browsedGroup?.id ? focusId : undefined}
                focusNestedId={selection?.type === 'namespace' || selection?.type === 'owner' || selection?.type === 'pod' ? selection.id : undefined}
                focusGroupId={focusId === browsedGroup?.id ? focusId : undefined} focusRevision={focusedBrowser?.revision}
                viewRevision={viewRevision} onOwner={selectOwner} onRoute={selectRoute} onNamespace={browseNamespace} onPeer={selectPeer} hoveredFlowId={hoveredFlowId}
                selectedGroupId={browsedGroup?.id} onGroup={browseGroup} onGroupScroll={scrollGroup}
                visibleGroupMemberIds={browsedGroup ? new Set(groupMembers.map(member => member.id)) : undefined}
                hoveredGroupMemberId={browsedGroup ? hoveredRow : undefined} hoveredNodeNamespace={canBrowseFloors ? (hoveredRow ?? hoveredOperationNamespace) : hoveredOperationNamespace}
                showChildPreviews={showChildPreviews}
                highlights={map.highlights} onPod={selectPod}
                browsingNode={browsingNode?.id} onBrowseNode={layout === 'nodes' ? browseNode : undefined}
                onStepFloor={canBrowseFloors ? stepFloor : undefined} ownerPodPage={ownerPodPage ?? undefined}
                onStepOwnerPods={layout === 'owners' ? stepOwnerPods : undefined}
                onStepNamespaceChildren={layout === 'namespaces' ? stepNamespaceChildren : undefined} hoveredPodId={hoveredOwnerPodId}
                hoveredOwnerId={hoveredNamespaceOwnerId} selectedNamespaceId={selectedNamespaceName ?? hoveredOperationNamespace}
                childrenMode={layout === 'nodes' ? nodeChildrenMode : layout === 'namespaces' ? namespaceChildrenMode : undefined}
                namespacePageSize={layout === 'nodes' ? nodeNamespacePageSize : undefined} childPageSize={layout === 'nodes' ? nodeChildrenPageSize : undefined}
                hoveredNodeChildId={layout === 'nodes' && nodeChildrenMode !== 'namespaces' ? hoveredNodeChildId : undefined}
                onKeyboardHome={() => { setCameraResetTargetId(cameraTargetId); setViewRevision(value => value + 1); }}
                onKeyboardEscape={() => { setSelection(null); setBrowsedGroupId(undefined); setBrowserFocus(undefined); setHoveredBrowserRow(undefined); }}
                onKeyboardHelp={() => setShowKeyboardHelp(value => !value)}
                onKeyboardDebug={() => setShowDebugStats(value => !value)} showDebugStats={showDebugStats}
                cameraMode={cameraMode} onCameraMode={() => setCameraMode(value => value === 'overview' ? 'first-person' : 'overview')} />
              {showKeyboardHelp && <div className="keyboard-help" role="dialog" aria-label="Keyboard shortcuts">
                <strong>Keyboard shortcuts</strong>
                <span>Arrow keys / ZQSD · Pan or walk</span><span>Ctrl + Arrow keys / ZQSD · Rotate / look</span>
                <span>+ / − · Zoom</span><span>Page Up / Down · Browse pages</span>
                <span>Home · Reset view</span><span>Escape · Clear selection</span>
                <span>V · Toggle first-person / overview</span>
                <button type="button" onClick={() => setShowKeyboardHelp(false)}>Close</button>
              </div>}
              {(layout === 'owners' ? selectedNamespace?.owners : selectedNamespace?.pods) === 0 ?
                <p className="scene-message">{namespace} is empty</p> :
                inventory && !map.sites.length && <p className="scene-message">No matching resources in this view.</p>}
              <div className="scene-tools">
                <button type="button" title={running ? 'Pause animation' : 'Play animation'} aria-label={running ? 'Pause animation' : 'Play animation'} onClick={() => setRunning(value => !value)}>
                  {running ? <Pause size={17} /> : <Play size={17} />}
                </button>
                <button type="button" title="Reset camera" aria-label="Reset camera" onClick={() => {
                  setCameraResetTargetId(cameraTargetId);
                  setViewRevision(value => value + 1);
                }}><Crosshair size={18} /></button>
                <button type="button" title={cameraMode === 'first-person' ? 'Switch to overview camera' : 'Switch to first-person camera'} aria-label={cameraMode === 'first-person' ? 'Switch to overview camera' : 'Switch to first-person camera'} onClick={() => setCameraMode(value => value === 'overview' ? 'first-person' : 'overview')}>
                  <PersonStanding size={18} />
                </button>
              </div>
              <div className="scene-hint"><CircleHelp size={14} />
                {cameraMode === 'first-person' ? 'Click to capture mouse · Arrow keys / ZQSD to walk · Ctrl + Arrow keys / ZQSD to look · V to exit'
                : browsedGroup ? 'Scroll over the group to browse its list'
                  : map.siteGroups.length ? 'Click a group to browse · Hover for names'
                  : compactView ? 'Hover for names · Zoom in to see labels'
                  : canBrowseFloors ? 'Scroll over a node to browse namespaces · Scroll elsewhere to zoom'
                  : 'Drag to orbit · Scroll to zoom · Hover for details'}
              </div>
            </div>
            <div className="scene-footer">
              <div className="scene-footer-options">
                <span>{routes.length}{!focusedFlow && ` of ${map.totalRoutes}`} traffic links shown</span>
              </div>
              <div className="encoding-key">
                {!resources && <span><Box size={14} /> {layout !== 'owners' && mapNamespace === 'all' && !focusedFlow ? 'Select a namespace to see workload owners' : 'Workload owner'}</span>}
                {(resources || layout === 'owners' || mapNamespace !== 'all') && <span><Square size={12} /> Select a pod for traffic</span>}
                {endpointRoles.has('source') && <span><Square size={12} fill={endpointColors.source} /> Source</span>}
                {endpointRoles.has('destination') && <span><Square size={12} fill={endpointColors.destination} /> Destination</span>}
                {endpointRoles.has('both') && <span><Square size={12} fill={endpointColors.both} /> Source and destination</span>}
                {canBrowseFloors && <span className="boundary-key"><ChevronsUpDown size={14} /> Browse namespaces</span>}
                <span className="boundary-key"><Network size={14} /> {resources ? 'IP marker size shows traffic' : 'External peer size shows traffic'}</span>
                <span><Activity size={14} /> {widthKey[metric]} · Select a link to inspect it</span>
                {dnsMode ? <>
                  <span className="drop-key"><TriangleAlert size={14} /> DNS error</span>
                  <span className="boundary-key"><CircleHelp size={14} /> NXDOMAIN</span>
                </> : <span className="drop-key"><TriangleAlert size={14} /> Drops observed</span>}
              </div>
            </div>
          </section>

          {(hasNetworkMetrics || hasSidePanelContent || Boolean(health)) && <aside className={`flows-panel${!hasSidePanelContent && panelTab === 'insights' ? ' flows-panel-insights' : ''}`} ref={flowsPanel} aria-label="Topology details">
            {!hasSidePanelContent && <div className="panel-tabs" role="tablist" aria-label="Topology side panel">
              {health && <button type="button" role="tab" aria-selected={panelTab === 'insights'} onClick={() => setPanelTab('insights')}><ShieldCheck size={14} /> Platform insights</button>}
              {health && <button type="button" role="tab" aria-selected={panelTab === 'operations'} onClick={() => setPanelTab('operations')}><TriangleAlert size={14} /> Operations <span className="panel-tab-count">{operationItemCount(health)}</span></button>}
              {hasNetworkMetrics && <button type="button" role="tab" aria-selected={panelTab === 'traffic'} onClick={() => setPanelTab('traffic')}><Activity size={14} /> {dnsMode ? 'DNS flows' : tlsMode ? 'TLS flows' : selectedPod ? 'Pod traffic' : 'Network'}{flowQuery.trim() && ' (filtered)'} <span className="panel-tab-count">{ranked.length}</span></button>}
            </div>}
            {!hasSidePanelContent && panelTab === 'insights' && health && <ClusterHealthInsights health={health} />}
            {!hasSidePanelContent && panelTab === 'operations' && health && <OperationsInsights health={health} onSelect={selectOperationItem} onHover={hoverOperationItem} />}
            {activeFloorPage && browsingNode && selection?.type !== 'owner' && selection?.type !== 'pod' && selection?.type !== 'namespace' && (
              <>
                {activeNodeBrowserMode === 'namespaces' ? <NodeFloorBrowser key={browsingNode.id} node={browsingNode} page={browserPage} pageSize={nodeNamespacePageSize}
                  query={nodeNamespaceQuery} onQueryChange={query => { setNodeNamespaceQuery(query); setFloorPage(current => current ? { ...current, index: 0 } : current); }}
                  sort={nodeNamespaceSort} onSortChange={sort => { setNodeNamespaceSort(sort); setFloorPage(current => current ? { ...current, index: 0 } : current); }}
                  modeControls={<ChildrenModeControls options={[{ id: 'namespaces', name: 'Namespaces' }, { id: 'owners', name: 'Owners' }, { id: 'resources', name: 'Resources' }]}
                    value={activeNodeBrowserMode} onChange={value => nodeChildrenMode === 'all' ? setNodeBrowserMode(value as Exclude<NodeChildMode, 'all'>) : setNodeChildrenMode(value as NodeChildMode)} />}
                  floors={browserFloors}
                  onPage={index => setFloorPage(current => current?.nodeId === browsingNode.id && current.index !== index
                    ? { ...current, index } : current)}
                  onNamespace={browseNamespace}
                  colorForNamespace={name => snapshot.namespaceByName.get(name)?.color ?? '#8293aa'}
                  onFilterNode={() => addFilter(nodeOption(browsingNode))}
                  onFilterRegion={() => browsingNode.region && addFilter(regionOption(browsingNode.region))}
                  onFilterZone={() => addFilter(zoneOption(browsingNode.zone))}
                  filtered={inventoryFilters.some(filter => filter.kind === 'node' && filter.id === browsingNode.id)} hasFilters={filters.length > 0}
                  onHover={(id, over) => hoverBrowserRow(browsingNode.id, id, over)}
                  onClose={() => setFloorPage(null)} /> : <NodeChildrenBrowser node={browsingNode} mode={nodeChildrenMode} children={nodeChildren}
                    query={nodeChildQuery} onQueryChange={query => { setNodeChildQuery(query); setFloorPage(current => current ? { ...current, index: 0 } : current); }}
                    sort={nodeChildSort} onSortChange={sort => { setNodeChildSort(sort); setFloorPage(current => current ? { ...current, index: 0 } : current); }}
                    modeControls={<ChildrenModeControls options={[{ id: 'namespaces', name: 'Namespaces' }, { id: 'owners', name: 'Owners' }, { id: 'resources', name: 'Resources' }]}
                      value={activeNodeBrowserMode} onChange={value => nodeChildrenMode === 'all' ? setNodeBrowserMode(value as Exclude<NodeChildMode, 'all'>) : setNodeChildrenMode(value as NodeChildMode)} />}
                    page={nodeChildrenMode === 'all' ? nodeNestedPage : browserPage} pageSize={nodeChildrenPageSize} onPage={index => nodeChildrenMode === 'all'
                      ? setNodeNestedPage(index)
                      : setFloorPage(current => current?.nodeId === browsingNode.id && current.index !== index ? { ...current, index } : current)}
                    onSelect={id => activeNodeBrowserMode === 'owners'
                      ? (ownerById.has(id) && addFilter(ownerOption(ownerById.get(id)!)))
                      : filterPod(id)}
                    onHover={(id, over) => hoverBrowserRow(browsingNode.id, id, over)} onClose={() => setFloorPage(null)} hasFilters={filters.length > 0}
                    onFilterNode={() => addFilter(nodeOption(browsingNode))}
                    onFilterRegion={() => browsingNode.region && addFilter(regionOption(browsingNode.region))}
                    onFilterZone={() => addFilter(zoneOption(browsingNode.zone))}
                    filtered={inventoryFilters.some(filter => filter.kind === 'node' && filter.id === browsingNode.id)} />}
              </>
            )}
            {browsedGroup && (
              <GroupBrowser key={browsedGroup.id} group={browsedGroup} parent={parentGroup} members={groupMembers} listRef={groupList}
                query={groupMemberQuery} onQueryChange={setGroupMemberQuery} sort={groupMemberSort} onSortChange={setGroupMemberSort}
                selectedMemberId={layout === 'owners' && selection?.type === 'owner' ? selection.id : undefined}
                hasFilters={filters.length > 0}
                filtered={browsedGroup.ownerId ? filteredOwnerId === browsedGroup.ownerId : namespace === browsedGroup.namespace}
                onSelect={browsedGroup.containsOwners ? browseGroup : resources ? selectPod : selectOwner}
                onHover={(id, over) => hoverBrowserRow(browsedGroup.id, id, over)}
                onBack={browseGroup} onFilter={() => filterToGroup(browsedGroup)} onClose={() => setBrowsedGroupId(undefined)} />
            )}
            {selectedPod && (
              <PodDetails pod={selectedPod} close={clearPod} direction={podDirection} showDirection={hasNetworkMetrics} onFilter={addFilter} onDirection={next => {
                setPodDirection(next);
                setFlowLimit(pageSize);
              }} />
            )}
            {showTrafficTable && panelTab === 'traffic' && <>
            <div className="flows-header">
              <div className="metric-controls" role="group" aria-label="Flow metric" ref={flowMetricControls}>
                {metrics.map(({ id, name, icon: Icon }) => (
                  <button type="button" key={id} aria-pressed={metric === id} onClick={() => selectMetric(id)}><Icon size={14} /> {name}</button>
                ))}
              </div>
              <div className="flow-filter-row">
                <div className="traffic-scope">
                  <label htmlFor="traffic-filter">Quick filters</label>
                  <select id="traffic-filter" value={trafficFilter} onChange={event => setTrafficFilter(event.target.value as TrafficFilter)}>
                    <option value="all">None</option>
                    {metric === 'traffic' && <><option value="top-100">Top 100</option><option value="bottom-100">Bottom 100</option></>}
                    {metric === 'drops' && <><option value="top-drops-100">Top 100</option><option value="bottom-drops-100">Bottom 100</option></>}
                    {metric === 'latency' && <><option value="top-latency-100">Top 100</option><option value="bottom-latency-100">Bottom 100</option></>}
                    {metric === 'dns' && <><option value="top-dns-100">Top 100</option><option value="dns-without-errors">Without errors</option><option value="dns-with-errors">With errors</option></>}
                    {metric === 'tls' && <option value="top-tls-100">Top 100</option>}
                  </select>
                </div>
                <ListControls query={flowQuery} onQueryChange={query => { setFlowQuery(query); setFlowLimit(pageSize); }}
                  sort={flowSort} onSortChange={sort => { setFlowSort(sort); setFlowLimit(pageSize); }}
                  sortOptions={[{ id: 'count-desc', name: `${metric === 'traffic' ? 'Traffic' : metric === 'drops' ? 'Drops' : metric === 'latency' ? 'Latency' : metric === 'dns' ? 'DNS latency' : 'TLS'} high–low` }, { id: 'count-asc', name: `${metric === 'traffic' ? 'Traffic' : metric === 'drops' ? 'Drops' : metric === 'latency' ? 'Latency' : metric === 'dns' ? 'DNS latency' : 'TLS'} low–high` }, { id: 'name', name: 'Endpoints A–Z' }, { id: 'name-desc', name: 'Endpoints Z–A' }]}
                  placeholder="Search flows" label="Search traffic flows" />
              </div>
            </div>
            {selectedLink && !inspectedFlow && (
              <RouteDetails key={selectedLink.route.id} route={selectedLink.route} focusedFlow={selectedLink.flow}
                metric={metric} close={() => setSelection(null)} resources={showResourceEndpoints} onFlow={selectFlow} onFilter={addFilter}
                onHover={(id, hovered) => setHoveredFlowId(current => hovered ? id : current === id ? undefined : current)} />
            )}
            {inspectedFlow && <FlowDetails flow={inspectedFlow} close={() => setSelection(null)} resources={showResourceEndpoints} onPod={selectPod} />}
            </>}
            {selection?.type === 'namespace' && <>
              <NamespaceDetails name={selection.id} close={() => setSelection(null)} onOwnerFilter={id => {
              const owner = ownerById.get(id);
              if (owner) addFilter(ownerOption(owner));
            }}
              page={namespacePage} onPage={page => namespaceChildrenMode === 'all'
                ? setNamespaceNestedPage({ namespace: selection.id, index: page })
                : setNamespaceChildPage({ namespace: selection.id, index: page })}
              pageSize={namespaceChildrenPageSize}
              onPodFilter={filterPod}
              onHover={(id, over) => hoverBrowserRow(selection.id, id, over)} content={namespaceChildrenMode}
              hasFilters={filters.length > 0} filteredOwnerIds={inventory?.owners} filteredPodIds={inventory?.pods}
              query={namespaceContentQuery} onQueryChange={query => { setNamespaceContentQuery(query); setNamespaceChildPage({ namespace: selection.id, index: 0 }); setNamespaceNestedPage({ namespace: selection.id, index: 0 }); }}
              sort={namespaceContentSort} onSortChange={sort => { setNamespaceContentSort(sort); setNamespaceChildPage({ namespace: selection.id, index: 0 }); setNamespaceNestedPage({ namespace: selection.id, index: 0 }); }}
              filtered={namespace === selection.id} onFilter={() => addFilter({ kind: 'namespace', id: selection.id, name: selection.id, detail: '' })}
              modeControls={<ChildrenModeControls options={[{ id: 'all', name: 'All' }, { id: 'owners', name: 'Owners' }, { id: 'resources', name: 'Resources' }]}
                value={namespaceChildrenMode} onChange={value => setNamespaceChildrenMode(value as 'owners' | 'resources')} />} />
            </>}
            {selection?.type === 'owner' && <OwnerDetails id={selection.id} close={() => setSelection(null)} onPod={filterPod}
              podPage={ownerPage} pageSize={ownerChildrenPageSize} onPodPage={page => setOwnerPodPage({ ownerId: selection.id, index: page })}
              onPodHover={(id, over) => hoverBrowserRow(selection.id, id, over)}
              query={ownerPodQuery} onQueryChange={query => { setOwnerPodQuery(query); setOwnerPodPage({ ownerId: selection.id, index: 0 }); }}
              sort={ownerPodSort} onSortChange={sort => { setOwnerPodSort(sort); setOwnerPodPage({ ownerId: selection.id, index: 0 }); }}
              hasFilters={filters.length > 0} filteredPodIds={inventory?.pods}
              filtered={filteredOwnerId === selection.id} onFilter={addFilter} />}
            {selectedPeer && (
              <section className="inspector" aria-labelledby="peer-details-title">
                <div className="section-heading">
                  <h2 id="peer-details-title">{selectedPeer.name}</h2>
                  <button className="icon-button" type="button" aria-label="Close details" onClick={() => setSelection(null)}><X size={17} /></button>
                </div>
                <dl className="details">
                  <div><dt>IP address</dt><dd><button className="endpoint-button" type="button" onClick={() => addFilter({ kind: 'ip', id: selectedPeer.ip, name: selectedPeer.ip, detail: selectedPeer.name })}>{selectedPeer.ip}</button></dd></div>
                  <div><dt>Category</dt><dd>{selectedPeer.category}</dd></div>
                  <div><dt>Traffic</dt><dd>{peerTraffic}</dd></div>
                </dl>
              </section>
            )}
            {showTrafficTable && panelTab === 'traffic' && <>
            <ol className="flow-list">
              {ranked.slice(0, visibleFlowLimit).map(flow => (
                <li key={flow.id}>
                  <FlowRow flow={flow} metric={metric} showPods={Boolean(selectedPod)} resources={showResourceEndpoints}
                    active={selectedFlow?.id === flow.id} onInspect={selectFlow} onFilter={addFilter}
                    onHover={(id, hovered) => setHoveredFlowId(current => hovered ? id : current === id ? undefined : current)} />
                </li>
              ))}
            </ol>
            {ranked.length === 0 && <p className="panel-empty">{dnsMode ? 'No DNS flows for this selection.' : 'No observed flows for this selection.'}</p>}
            {visibleFlowLimit < ranked.length && (
              <button className="more-button" type="button" onClick={() => setFlowLimit(visibleFlowLimit + pageSize)}>
                Show more flows ({visibleFlowLimit} of {ranked.length})
              </button>
            )}
            </>}
          </aside>}
        </div>

      </main>
    </>
  );
}
