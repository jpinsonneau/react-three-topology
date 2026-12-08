import { namespacePalette } from './colors';

export type Layout = 'nodes' | 'namespaces' | 'owners' | 'resources';
export type Metric = 'traffic' | 'drops' | 'latency' | 'dns' | 'tls';
type FlowDirection = 'internal' | 'ingress' | 'egress';
export type TrafficScope = 'all' | 'external' | 'top-100' | 'bottom-100' | 'top-drops-100' | 'bottom-drops-100' |
  'top-latency-100' | 'bottom-latency-100' | FlowDirection;
export type TrafficFilter = 'all' | 'top-100' | 'bottom-100' | 'top-drops-100' | 'bottom-drops-100' |
  'top-latency-100' | 'bottom-latency-100' | 'top-dns-100' | 'dns-without-errors' | 'dns-with-errors' | 'top-tls-100';

export type ResourceUsage = { cpuCores?: number; memoryBytes?: number };
export type NodeHealth = {
  ready?: boolean;
  memoryPressure?: boolean;
  diskPressure?: boolean;
  pidPressure?: boolean;
  unschedulable?: boolean;
  load1?: number;
  cpuPercent?: number;
  memoryPercent?: number;
  diskPercent?: number;
  podCount?: number;
};
export type ClusterNode = { id: string; name: string; zone: string; region?: string; allocatableCpuCores?: number; allocatableMemoryBytes?: number; requestedCpuCores?: number; requestedMemoryBytes?: number; health?: NodeHealth } & ResourceUsage;
export type WorkloadKind = 'Deployment' | 'DaemonSet' | 'ReplicaSet' | 'StatefulSet' | 'CronJob' | 'Job';
export type WorkloadOwner = { id: string; name: string; namespace: string; kind: WorkloadKind; image?: string; version?: string; rolloutAgeMs?: number };
export type Placement = { id: string; ownerId: string; nodeId: string; pods: number };
export type PodHealth = { ready?: boolean; restarts?: number; oomKills?: number; reason?: string };
export type Pod = { id: string; name: string; ip: string; namespace: string; node: string; ownerId?: string; placementId?: string; image?: string; qosClass?: string; security?: { privileged?: boolean; hostNetwork?: boolean; runAsRoot?: boolean }; health?: PodHealth } & ResourceUsage;
export type ExternalPeer = { id: string; name: string; category: string; ip: string };
export type FlowSide = 'source' | 'destination';
export type ResourceEndpoint = { id: string; name: string } & (
  { kind: 'pod'; pod: Pod } | { kind: 'ip'; external?: ExternalPeer }
);
export type DnsObservation = {
  responseCode: string;
  latencyMs: number | null;
  name?: string;
  queryType?: string;
};
export type LokiFlowDetails = {
  protocol?: string;
  sourcePort?: number;
  destinationPort?: number;
  bytes?: number;
  packets?: number;
  interfaces: string[];
  networkNames: string[];
  flags: string[];
  dropCause?: string;
  dropState?: string;
  dscp?: number;
  rttMs?: number;
};
export type TlsDetails = {
  versions: string[];
  flags: string[];
  groups: string[];
  packetTypes: string[];
};
export type TrafficFlow = {
  id: string;
  source: string;
  destination: string;
  sourcePodId?: string;
  destinationPodId?: string;
  sourceIp: string;
  destinationIp: string;
  mbps: number;
  drops: number;
  rttMs: number | null;
  rttSamples: number;
  dns?: DnsObservation;
  tls?: TlsDetails;
  loki?: LokiFlowDetails;
  cause?: string;
};

export type WorkloadHealth = {
  id: string;
  namespace: string;
  name: string;
  kind: WorkloadKind;
  desired?: number;
  current?: number;
  available?: number;
  ready?: number;
  unavailable?: number;
  restarts?: number;
  oomKills?: number;
  rolloutAgeMs?: number;
  healthy: boolean;
};

export type ClusterHealth = {
  workloads: WorkloadHealth[];
  unhealthyWorkloads: number;
  restartingPods: number;
  oomPods: number;
  notReadyPods: number;
  warningEvents: number;
  recentWarnings: Array<{ reason?: string; message?: string; namespace?: string; name?: string; lastTimestamp?: string }>;
  services: { total: number; withoutReadyEndpoints: number; external: number };
  routes: { total: number; admitted: number; rejected: number; tls: number };
  storage: { total: number; bound: number; pending: number; failed: number };
  policies: {
    namespaces: number; protectedNamespaces: number; total: number; namespacesWithoutPolicy?: number;
    defaultDenyNamespaces?: number; defaultDenyIngressNamespaces?: number; defaultDenyEgressNamespaces?: number;
    selectedPods?: number; unusedPolicies?: number;
    details?: Array<{ name: string; namespace: string; selectedPods: number; ingressRules: number; egressRules: number; defaultDenyIngress: boolean; defaultDenyEgress: boolean }>;
  };
  disruptionBudgets: { total: number; atRisk: number };
  jobs: { total: number; failed: number; active: number };
  operators?: { total: number; degraded: number; unavailable: number };
  scheduling: { unschedulableNodes: number; zones: number; regions: number };
  autoscaling: { total: number; atLimit: number };
  cronJobs: { total: number; missedOrFailed: number };
  dns?: { requests?: number; errors?: number; errorRate?: number };
  controlPlane?: { apiRequestRate?: number; apiErrorRate?: number; apiLatencyMs?: number };
  security: { serviceAccounts: number; roleBindings: number; clusterRoleBindings: number; sccs?: number };
  imagePullFailures: number;
  application: { servicesHealthy: number; servicesTotal: number; pendingPods: number; failedPods: number };
  efficiency: { requestedCpuCores: number; requestedMemoryBytes: number; podsWithRequests: number; overProvisionedPods: number };
  securityRisks: { privilegedPods: number; hostNetworkPods: number; rootContainers: number; namespacesWithoutPolicy: number };
  lifecycle?: { kubernetesVersion?: string; deprecatedApiCount?: number };
  slo?: { services: number; healthy: number; errorBudgetRemaining?: number; p95LatencyMs?: number; errorRate?: number };
  dependencies?: { services: number; critical: number; unhealthy: number };
  changes?: { recentDeployments: number; rollouts: number; scalingEvents: number; configChanges: number };
  cost?: { hourlyTotal?: number; overProvisionedCpuCores?: number; overProvisionedMemoryBytes?: number; idleWorkloads?: number };
  vulnerabilities?: { workloads: number; critical: number; high: number; imagesScanned: number };
  storageDetails?: { usedBytes?: number; capacityBytes?: number; growthBytesPerDay?: number; backupAgeHours?: number };
  traces?: { services: number; spansPerSecond?: number; errorRate?: number; slowSpans?: number };
  fleet?: { clusters: number; versionDrift?: number; policyDrift?: number; regionalIncidents?: number };
  freshness?: { kubernetes?: string; prometheus?: string; loki?: string };
  servicesDetail?: Array<{ name: string; namespace?: string; type?: string; readyEndpoints?: number; desiredEndpoints?: number; ports?: string[]; route?: string; tls?: boolean }>;
  dependencyDetail?: Array<{ source: string; destination: string; critical?: boolean; healthy?: boolean }>;
  sourceStatus?: { kubernetes?: 'available' | 'unavailable' | 'unauthorized'; prometheus?: 'available' | 'unavailable' | 'unauthorized'; loki?: 'available' | 'unavailable' | 'unauthorized' };
  podCount: number;
};

type InventoryInput = {
  nodes: ClusterNode[];
  namespaceNames: string[];
  owners: WorkloadOwner[];
  placements: Placement[];
  externals: ExternalPeer[];
  standalonePods?: Pod[];
  pods?: Pod[];
};

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function createInventory({ nodes, namespaceNames, owners, placements, externals, standalonePods = [], pods: suppliedPods }: InventoryInput) {
  const ownerById = new Map(owners.map(owner => [owner.id, owner]));
  const nodeById = new Map(nodes.map(node => [node.id, node]));
  // API snapshots can briefly contain pods whose owner or node disappeared
  // during the read (for example while a node is being replaced). Keep those
  // stale placements out of every derived index instead of dereferencing an
  // absent owner/node and breaking the whole live snapshot.
  const validPlacements = placements.filter(placement => ownerById.has(placement.ownerId) && nodeById.has(placement.nodeId));
  const placementsByOwner = groupBy(validPlacements, placement => placement.ownerId);
  const placedPods = suppliedPods ?? validPlacements.flatMap(placement => {
    const owner = ownerById.get(placement.ownerId)!;
    const node = nodeById.get(placement.nodeId)!.name;
    return Array.from({ length: placement.pods }, (_, index) => ({
      id: `${placement.id}/${index + 1}`,
      name: `${owner.name}-${node}-${String(index + 1).padStart(2, '0')}`,
      namespace: owner.namespace, node, ownerId: owner.id, placementId: placement.id,
    }));
  }).map((pod, index): Pod => ({ ...pod, ip: `10.128.${Math.floor(index / 254)}.${index % 254 + 1}` }));
  const pods = [...placedPods, ...standalonePods];
  const podById = new Map(pods.map(pod => [pod.id, pod]));
  const podsByOwner = groupBy(pods, pod => pod.ownerId ?? '');
  const podsByNode = groupBy(pods, pod => pod.node);
  const podsByNamespace = groupBy(pods, pod => pod.namespace);
  const podsByPlacement = groupBy(pods, pod => pod.placementId ?? '');
  const ownerGroups = groupBy(owners, owner => owner.namespace);
  const podGroups = groupBy(pods, pod => pod.namespace);
  const ownersByNode = new Map<string, WorkloadOwner[]>();
  for (const [nodeName, nodePods] of podsByNode) {
    const seen = new Set<string>();
    const nodeOwners: WorkloadOwner[] = [];
    for (const pod of nodePods) {
      if (!pod.ownerId || seen.has(pod.ownerId)) continue;
      const owner = ownerById.get(pod.ownerId);
      if (owner) { seen.add(owner.id); nodeOwners.push(owner); }
    }
    ownersByNode.set(nodeName, nodeOwners);
  }
  const namespaces = namespaceNames.map((name, index) => ({
    name, owners: ownerGroups.get(name)?.length ?? 0, color: namespacePalette[index % namespacePalette.length],
    pods: podGroups.get(name)?.length ?? 0,
  }));
  const namespaceByName = new Map(namespaces.map(namespace => [namespace.name, namespace]));
  const endpoints = new Map(validPlacements.map(placement => {
    const owner = ownerById.get(placement.ownerId)!;
    return [placement.id, { kind: 'workload' as const, ...placement, name: owner.name, namespace: owner.namespace, node: nodeById.get(placement.nodeId)! }];
  }));
  const externalById = new Map(externals.map(external => [external.id, { kind: 'external' as const, ...external }]));
  const nodeFloors = new Map([...groupBy(validPlacements, placement => placement.nodeId)].map(([nodeId, values]) => [
    nodeId, [...groupBy(values, placement => ownerById.get(placement.ownerId)!.namespace)].map(([namespace, entries]) => ({
      namespace, entries, pods: entries.reduce((total, entry) => total + entry.pods, 0),
    })).sort((a, b) => b.pods - a.pods || a.namespace.localeCompare(b.namespace)),
  ]));

  function endpoint(id: string) {
    return endpoints.get(id) ?? externalById.get(id)!;
  }

  function flowResource(flow: TrafficFlow, side: FlowSide): ResourceEndpoint {
    const podId = flow[`${side}PodId`];
    const pod = podId ? podById.get(podId) : undefined;
    if (pod) return { id: pod.id, name: pod.name, kind: 'pod', pod };
    const ip = flow[`${side}Ip`];
    return { id: `ip:${ip}`, name: ip, kind: 'ip', external: externalById.get(flow[side]) };
  }

  function flowDirection(flow: TrafficFlow): FlowDirection {
    if (endpoint(flow.source).kind === 'external') return 'ingress';
    if (endpoint(flow.destination).kind === 'external') return 'egress';
    return 'internal';
  }

  function matchesNamespace(flow: TrafficFlow, namespace: string) {
    return namespace === 'all' || [endpoint(flow.source), endpoint(flow.destination)].some(
      peer => peer.kind === 'workload' && peer.namespace === namespace,
    );
  }

  return {
    nodes, namespaces, owners, pods, externals, ownerById, namespaceByName, podById, nodeById,
    endpoint, flowResource, flowDirection, matchesNamespace,
    ownersFor: (namespace: string) => ownerGroups.get(namespace) ?? [],
    placementsFor: (ownerId: string) => placementsByOwner.get(ownerId) ?? [],
    podsForOwner: (ownerId: string) => podsByOwner.get(ownerId) ?? [],
    podsForNode: (nodeName: string) => podsByNode.get(nodeName) ?? [],
    podsForNamespace: (namespace: string) => podsByNamespace.get(namespace) ?? [],
    directPodsForNamespace: (namespace: string) => (podsByNamespace.get(namespace) ?? []).filter(pod => !pod.ownerId),
    ownersForNode: (nodeName: string) => ownersByNode.get(nodeName) ?? [],
    namespaceChildrenCount: (namespace: string) => (ownerGroups.get(namespace)?.length ?? 0) + (podsByNamespace.get(namespace) ?? []).filter(pod => !pod.ownerId).length,
    podsForPlacement: (placementId: string) => podsByPlacement.get(placementId) ?? [],
    floorsForNode: (nodeId: string) => nodeFloors.get(nodeId) ?? [],
  };
}

export type Topology = ReturnType<typeof createInventory> & { flows: TrafficFlow[]; health?: ClusterHealth };

export function dnsSeverity(dns?: DnsObservation) {
  if (!dns) return 0;
  if (dns.responseCode === 'UNKNOWN') return 0;
  if (dns.responseCode === 'NOERROR') return 1;
  return dns.responseCode === 'NXDOMAIN' ? 2 : 3;
}

export function compareDns(a?: DnsObservation, b?: DnsObservation) {
  return dnsSeverity(b) - dnsSeverity(a) || (b?.latencyMs ?? -1) - (a?.latencyMs ?? -1);
}

export function summarizeDns(flows: TrafficFlow[]) {
  const latencies: number[] = [];
  let count = 0;
  let errors = 0;
  let nxDomain = 0;
  for (const { dns } of flows) {
    if (!dns) continue;
    count++;
    const severity = dnsSeverity(dns);
    if (severity === 3) errors++;
    if (severity === 2) nxDomain++;
    if (dns.latencyMs !== null) latencies.push(dns.latencyMs);
  }
  latencies.sort((a, b) => a - b);
  const p95Ms = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null;
  return { count, errors, nxDomain, p95Ms };
}

export function summarizeTls(flows: TrafficFlow[]) {
  const tlsFlows = flows.filter(flow => flow.tls);
  const values = (field: keyof TlsDetails) => [...new Set(tlsFlows.flatMap(flow => flow.tls?.[field] ?? []))];
  return { count: tlsFlows.length, versions: values('versions'), flags: values('flags'), groups: values('groups'), packetTypes: values('packetTypes') };
}

type Signals = Pick<TrafficFlow, 'drops' | 'mbps' | 'rttMs' | 'dns' | 'tls'>;
export function compareFlows(metric: Metric) {
  return (a: Signals, b: Signals) => {
    if (metric === 'drops') return b.drops - a.drops || b.mbps - a.mbps;
    if (metric === 'latency') return (b.rttMs ?? -1) - (a.rttMs ?? -1);
    if (metric === 'dns') return compareDns(a.dns, b.dns) || b.mbps - a.mbps;
    if (metric === 'tls') return Number(Boolean(b.tls)) - Number(Boolean(a.tls)) || b.mbps - a.mbps;
    return b.mbps - a.mbps;
  };
}

export function formatRate(mbps: number) {
  if (mbps > 0 && mbps < 1) return `${Math.round(mbps * 1000).toLocaleString('en-US')} kb/s`;
  const amount = mbps >= 1000 ? mbps / 1000 : mbps;
  const precision = mbps >= 1000 ? 2 : 1;
  return `${amount.toLocaleString('en-US', { maximumFractionDigits: precision })} ${mbps >= 1000 ? 'Gb/s' : 'Mb/s'}`;
}

/** Formats counters for compact cards and labels without exposing float noise. */
export function formatCompactNumber(value: number, maximumFractionDigits = 1) {
  if (!Number.isFinite(value)) return 'Unavailable';
  const absolute = Math.abs(value);
  const units = [
    { threshold: 1e9, suffix: 'B' },
    { threshold: 1e6, suffix: 'M' },
    { threshold: 1e3, suffix: 'k' },
  ];
  const unit = units.find(candidate => absolute >= candidate.threshold);
  const amount = unit ? value / unit.threshold : value;
  const precision = unit || absolute >= 10 ? maximumFractionDigits : Math.min(2, maximumFractionDigits + 1);
  return `${amount.toLocaleString('en-US', { maximumFractionDigits: precision })}${unit?.suffix ?? ''}`;
}

export function formatPacketsPerSecond(value: number) {
  return `${formatCompactNumber(value)} pkt/s`;
}

export function formatMilliseconds(value: number) {
  return `${formatCompactNumber(value)} ms`;
}

export function formatCpu(cores?: number) {
  if (cores == null || !Number.isFinite(cores)) return 'Unavailable';
  if (cores < 1) return `${Math.round(cores * 1000)} mCPU`;
  return `${cores.toLocaleString('en-US', { maximumFractionDigits: 2 })} CPU`;
}

export function formatBytes(bytes?: number) {
  if (bytes == null || !Number.isFinite(bytes)) return 'Unavailable';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString('en-US', { maximumFractionDigits: unit === 0 ? 0 : 1 })} ${units[unit]}`;
}
