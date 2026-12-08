export type Layout = 'nodes' | 'namespaces' | 'owners' | 'resources';
export type Metric = 'traffic' | 'drops' | 'latency' | 'dns' | 'tls';
export type FlowDirection = 'internal' | 'ingress' | 'egress';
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
