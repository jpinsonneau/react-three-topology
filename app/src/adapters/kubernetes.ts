import { createInventory } from '../models/topology';
import type { ClusterHealth, ClusterNode, ExternalPeer, LokiFlowDetails, Placement, Pod, ResourceUsage, Topology, TrafficFlow, TlsDetails, WorkloadKind, WorkloadOwner } from '../models/topology';
import type { DataSourceLoadOptions, KubernetesCapabilities, QueryProgress, TopologyLoadResult } from '../models/data-source';

let apiPrefix = import.meta.env.VITE_KUBE_API_PREFIX ?? '/kube-api';
let prometheusPrefix = import.meta.env.VITE_PROMETHEUS_API_PREFIX ?? '/prometheus-api';
let lokiPrefix = import.meta.env.VITE_LOKI_API_PREFIX ?? '/loki-api';

export type KubernetesEndpointConfig = {
  apiPrefix?: string;
  prometheusPrefix?: string;
  lokiPrefix?: string;
};

/** Configure the browser-side API paths used by embedded integrations such as Headlamp. */
export function configureKubernetesEndpoints(config: KubernetesEndpointConfig) {
  if (config.apiPrefix !== undefined) apiPrefix = config.apiPrefix.replace(/\/$/, '');
  if (config.prometheusPrefix !== undefined) prometheusPrefix = config.prometheusPrefix.replace(/\/$/, '');
  if (config.lokiPrefix !== undefined) lokiPrefix = config.lokiPrefix.replace(/\/$/, '');
}

type KubernetesObject = {
  metadata?: {
    name?: string;
    namespace?: string;
    uid?: string;
    ownerReferences?: Array<{ apiVersion?: string; kind?: string; name?: string; controller?: boolean }>;
    labels?: Record<string, string>;
  };
};

type KubernetesList<T extends KubernetesObject> = { items?: T[] };
type PrometheusResult = { metric: Record<string, string>; value?: [number, string]; values?: Array<[number, string]> };
type PrometheusResponse = { status?: string; data?: { resultType?: string; result?: PrometheusResult[] } };
type LokiResult = { stream?: Record<string, string>; values?: Array<[string, string]> };
type LokiResponse = { data?: { result?: LokiResult[] } };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertApiPayload(value: unknown, source: string): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${source} returned an invalid JSON object`);
  if ('items' in value && (!Array.isArray(value.items) || value.items.some(item => !isRecord(item) || !isRecord(item.metadata)))) {
    throw new Error(`${source} returned an invalid Kubernetes resource list`);
  }
}

function assertKubernetesList(value: unknown, source: string): asserts value is { items: Record<string, unknown>[] } {
  assertApiPayload(value, source);
  if (!Array.isArray(value.items) || value.items.some(item => !isRecord(item) || !isRecord(item.metadata))) {
    throw new Error(`${source} returned an invalid Kubernetes resource list`);
  }
}

export type KubernetesNode = KubernetesObject & { metadata: NonNullable<KubernetesObject['metadata']>; spec?: { unschedulable?: boolean }; status?: { conditions?: Array<{ type?: string; status?: string }> } };
export type KubernetesNamespace = KubernetesObject & { metadata: NonNullable<KubernetesObject['metadata']> };
export type KubernetesPod = KubernetesObject & {
  metadata: NonNullable<KubernetesObject['metadata']>;
  status?: { podIP?: string };
  spec?: { nodeName?: string; hostNetwork?: boolean; containers?: Array<{ securityContext?: { privileged?: boolean; runAsUser?: number; runAsNonRoot?: boolean }; resources?: { requests?: Record<string, string>; limits?: Record<string, string> } }> };
};

export type KubernetesWorkload = KubernetesObject & {
  metadata: NonNullable<KubernetesObject['metadata']>;
  spec?: Record<string, unknown>;
  status?: Record<string, unknown>;
};

export type KubernetesInventoryInput = {
  nodes: KubernetesNode[];
  namespaces: KubernetesNamespace[];
  pods: KubernetesPod[];
  workloads?: Array<{ kind: WorkloadKind; items: KubernetesWorkload[] }>;
  usage?: { nodes?: Map<string, ResourceUsage>; pods?: Map<string, ResourceUsage> };
  externals?: ExternalPeer[];
  health?: ClusterHealth;
};

export type KubernetesLoadResult = TopologyLoadResult;
export type ResourceUsageMaps = { nodes: Map<string, ResourceUsage>; pods: Map<string, ResourceUsage> };
export type KubernetesLoadOptions = DataSourceLoadOptions;

function objectName(object: KubernetesObject) {
  return object.metadata?.name ?? '';
}

function objectNamespace(object: KubernetesObject) {
  return object.metadata?.namespace ?? '';
}

function resourceKey(namespace: string, kind: string, name: string) {
  return `${namespace}/${kind}/${name}`;
}

function workloadKind(kind: string): WorkloadKind | undefined {
  if (kind === 'Deployment' || kind === 'DaemonSet' || kind === 'ReplicaSet' || kind === 'StatefulSet' || kind === 'CronJob' || kind === 'Job') {
    return kind;
  }
  return undefined;
}

function ownerReference(object: KubernetesObject) {
  return object.metadata?.ownerReferences?.find(reference => reference.controller !== false) ?? object.metadata?.ownerReferences?.[0];
}

function stablePodIp(namespace: string, name: string) {
  const value = Array.from(`${namespace}/${name}`).reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 17);
  return `pod-${value.toString(16)}`;
}

/**
 * Converts Kubernetes API objects into the topology model used by the 3D view.
 * This function intentionally has no network dependency, making it usable with
 * API fixtures and keeping the mock UI independent from a cluster.
 */
export function buildTopologyFromKubernetes({ nodes: nodeObjects, namespaces: namespaceObjects, pods: podObjects, workloads = [], usage, externals = [], health }: KubernetesInventoryInput): Topology {
  const nodes: ClusterNode[] = nodeObjects.map(node => ({
    id: objectName(node),
    name: objectName(node),
    zone: node.metadata.labels?.['topology.kubernetes.io/zone'] ?? node.metadata.labels?.['failure-domain.beta.kubernetes.io/zone'] ?? 'unknown-zone',
    region: node.metadata.labels?.['topology.kubernetes.io/region'] ?? node.metadata.labels?.['failure-domain.beta.kubernetes.io/region'] ?? 'unknown-region',
    ...(node.status || node.spec ? { health: {
      ready: node.status?.conditions?.find(condition => condition.type === 'Ready')?.status === 'True',
      memoryPressure: node.status?.conditions?.find(condition => condition.type === 'MemoryPressure')?.status === 'True',
      diskPressure: node.status?.conditions?.find(condition => condition.type === 'DiskPressure')?.status === 'True',
      pidPressure: node.status?.conditions?.find(condition => condition.type === 'PIDPressure')?.status === 'True',
      unschedulable: node.spec?.unschedulable,
    } } : {}),
    ...usage?.nodes?.get(objectName(node)),
  })).filter(node => node.id);
  const nodeByName = new Map(nodes.map(node => [node.name, node]));
  const namespaceNames = namespaceObjects.map(objectName).filter(Boolean);

  const knownOwners = new Map<string, WorkloadOwner>();
  const workloadParents = new Map<string, { kind: string; namespace: string; name: string }>();
  for (const { kind, items } of workloads) {
    for (const item of items) {
      const namespace = objectNamespace(item);
      const name = objectName(item);
      if (!name) continue;
      knownOwners.set(resourceKey(namespace, kind, name), { id: `${namespace}/${name}`, name, namespace, kind });
      const parent = ownerReference(item);
      if (parent?.kind && parent.name) workloadParents.set(resourceKey(namespace, kind, name), { kind: parent.kind, namespace, name: parent.name });
    }
  }

  function resolveOwner(pod: KubernetesPod) {
    const namespace = objectNamespace(pod);
    const reference = ownerReference(pod);
    if (!reference?.kind || !reference.name) return undefined;
    let kind = reference.kind;
    let name = reference.name;
    const visited = new Set<string>();
    while (kind === 'ReplicaSet' || kind === 'Job') {
      const key = resourceKey(namespace, kind, name);
      if (visited.has(key)) break;
      visited.add(key);
      const parent = workloadParents.get(key);
      if (!parent) break;
      kind = parent.kind;
      name = parent.name;
    }
    const normalizedKind = workloadKind(kind);
    if (!normalizedKind) return undefined;
    const id = `${namespace}/${name}`;
    if (!knownOwners.has(resourceKey(namespace, kind, name))) knownOwners.set(resourceKey(namespace, kind, name), { id, name, namespace, kind: normalizedKind });
    return knownOwners.get(resourceKey(namespace, kind, name));
  }

  const placementsByOwnerNode = new Map<string, Placement>();
  const ownedPods: Pod[] = [];
  const standalonePods: Pod[] = [];
  for (const pod of podObjects) {
    const namespace = objectNamespace(pod);
    const name = objectName(pod);
    const nodeName = pod.spec?.nodeName;
    const owner = resolveOwner(pod);
    const podModel: Pod = {
      id: `${namespace}/${name}`,
      name,
      namespace,
      node: nodeName ?? 'unassigned',
      ip: pod.status?.podIP ?? stablePodIp(namespace, name),
      ownerId: owner?.id,
      ...usage?.pods?.get(`${namespace}/${name}`),
    };
    if (!owner) {
      standalonePods.push(podModel);
      continue;
    }
    if (!nodeName || !nodeByName.has(nodeName)) continue;
    const key = `${owner.id}@${nodeName}`;
    ownedPods.push({ ...podModel, placementId: key });
    const existing = placementsByOwnerNode.get(key);
    if (existing) existing.pods += 1;
    else placementsByOwnerNode.set(key, { id: key, ownerId: owner.id, nodeId: nodeName, pods: 1 });
  }

  const placements = [...placementsByOwnerNode.values()];
  const owners = [...knownOwners.values()].filter(owner => {
    const parent = workloadParents.get(resourceKey(owner.namespace, owner.kind, owner.name));
    // Present the highest controller as the workload owner. ReplicaSets and
    // Jobs remain visible when they are not controlled by a Deployment or
    // CronJob, which also keeps clusters with partial permissions useful.
    return !parent || !knownOwners.has(resourceKey(parent.namespace, parent.kind, parent.name));
  });
  const inventory = createInventory({
    nodes,
    namespaceNames,
    owners,
    placements,
    externals,
    pods: ownedPods,
    standalonePods,
  });
  return { ...inventory, flows: [], health };
}

async function requestJson<T>(path: string): Promise<T> {
  const response = await fetch(`${apiPrefix}${path}`);
  if (!response.ok) throw new Error(`Kubernetes API ${response.status} for ${path}`);
  const body: unknown = await response.json();
  assertApiPayload(body, `Kubernetes API ${path}`);
  return body as T;
}

async function requestKubernetesList<T extends KubernetesObject>(path: string): Promise<KubernetesList<T>> {
  const result = await requestJson<unknown>(path);
  assertKubernetesList(result, `Kubernetes API ${path}`);
  return result as KubernetesList<T>;
}

async function requestOptional<T>(path: string) {
  try {
    return await requestJson<T>(path);
  } catch {
    return undefined;
  }
}

async function requestPrometheus<T>(path: string, query?: string): Promise<T> {
  const suffix = query ? `${path}?${new URLSearchParams({ query })}` : path;
  const response = await fetch(`${prometheusPrefix}${suffix}`);
  if (!response.ok) throw new Error(`Prometheus API ${response.status}`);
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error('Prometheus API returned an invalid JSON object');
  if (body.status === 'error') throw new Error(typeof body.error === 'string' ? body.error : 'Prometheus query failed');
  if (body.status !== 'success') throw new Error('Prometheus API response is missing a successful status');
  if (path.endsWith('/query') && (!isRecord(body.data) || !Array.isArray(body.data.result) || body.data.result.some(result =>
    !isRecord(result) || !isRecord(result.metric) || Object.values(result.metric).some(value => typeof value !== 'string')))) {
    throw new Error('Prometheus API returned an invalid query result');
  }
  if (path.includes('/label/') && !Array.isArray(body.data)) throw new Error('Prometheus API returned invalid label values');
  return body as T;
}

async function requestPrometheusOptional<T>(path: string, query?: string) {
  try {
    return await requestPrometheus<T>(path, query);
  } catch {
    return undefined;
  }
}

async function requestLokiOptional<T>(path: string, params: Record<string, string>) {
  try {
    const response = await fetch(`${lokiPrefix}${path}?${new URLSearchParams(params)}`);
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    if (!isRecord(body)) return undefined;
    if (path.endsWith('/query_range') && (!isRecord(body.data) || !Array.isArray(body.data.result) || body.data.result.some(result =>
      !isRecord(result) || !isRecord(result.stream) || !Array.isArray(result.values) || result.values.some(value => !Array.isArray(value) || value.length < 2)))) {
      return undefined;
    }
    return body as T;
  } catch {
    return undefined;
  }
}

function parseQuantity(value?: string) {
  if (!value) return undefined;
  const match = value.trim().match(/^([0-9]+(?:\.[0-9]+)?)(n|u|m|Ki|Mi|Gi|Ti|K|M|G|T)?$/);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const suffix = match[2] ?? '';
  if (suffix === 'n') return amount / 1e9;
  if (suffix === 'u') return amount / 1e6;
  if (suffix === 'm') return amount / 1000;
  if (suffix === 'Ki' || suffix === 'K') return amount * 1024;
  if (suffix === 'Mi' || suffix === 'M') return amount * 1024 ** 2;
  if (suffix === 'Gi' || suffix === 'G') return amount * 1024 ** 3;
  if (suffix === 'Ti' || suffix === 'T') return amount * 1024 ** 4;
  return amount;
}

function sumUsage(containers: Array<{ usage?: Record<string, string> }> = []) {
  let cpuCores = 0;
  let memoryBytes = 0;
  let hasCpu = false;
  let hasMemory = false;
  for (const container of containers) {
    const cpu = parseQuantity(container.usage?.cpu);
    const memory = parseQuantity(container.usage?.memory);
    if (cpu != null) { cpuCores += cpu; hasCpu = true; }
    if (memory != null) { memoryBytes += memory; hasMemory = true; }
  }
  return { cpuCores: hasCpu ? cpuCores : undefined, memoryBytes: hasMemory ? memoryBytes : undefined };
}

async function loadResourceUsage(version: string | undefined) {
  if (!version) return undefined;
  const [nodes, pods] = await Promise.all([
    requestOptional<{ items?: Array<{ metadata?: { name?: string }; usage?: Record<string, string> }> }>(`/apis/metrics.k8s.io/${version}/nodes`),
    requestOptional<{ items?: Array<{ metadata?: { name?: string; namespace?: string }; containers?: Array<{ usage?: Record<string, string> }> }> }>(`/apis/metrics.k8s.io/${version}/pods`),
  ]);
  const nodeUsage = new Map<string, ResourceUsage>();
  for (const node of nodes?.items ?? []) {
    const usage = sumUsage([{ usage: node.usage }]);
    if (usage.cpuCores != null || usage.memoryBytes != null) nodeUsage.set(node.metadata?.name ?? '', usage);
  }
  const podUsage = new Map<string, ResourceUsage>();
  for (const pod of pods?.items ?? []) {
    const key = `${pod.metadata?.namespace ?? ''}/${pod.metadata?.name ?? ''}`;
    const usage = sumUsage(pod.containers);
    if (usage.cpuCores != null || usage.memoryBytes != null) podUsage.set(key, usage);
  }
  return { nodes: nodeUsage, pods: podUsage };
}

function addResourceUsage(target: Map<string, ResourceUsage>, key: string, usage: ResourceUsage) {
  if (!key) return;
  const current = target.get(key);
  target.set(key, {
    cpuCores: usage.cpuCores == null ? current?.cpuCores : (current?.cpuCores ?? 0) + usage.cpuCores,
    memoryBytes: usage.memoryBytes == null ? current?.memoryBytes : (current?.memoryBytes ?? 0) + usage.memoryBytes,
  });
}

async function loadPrometheusResourceUsage(capabilities: KubernetesCapabilities): Promise<ResourceUsageMaps | undefined> {
  if (!capabilities.prometheusApi) return undefined;
  const has = (name: string) => capabilities.prometheusMetrics.has(name);
  const podCpu = has('container_cpu_usage_seconds_total')
    ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(container_cpu_usage_seconds_total{pod!=""}[5m])) by (namespace,pod,node)') : Promise.resolve(undefined);
  const podMemory = has('container_memory_working_set_bytes')
    ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(container_memory_working_set_bytes{pod!=""}) by (namespace,pod,node)') : Promise.resolve(undefined);
  const nodeCpu = has('node_cpu_seconds_total')
    ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(node_cpu_seconds_total{mode!="idle"}[5m])) by (node,instance)') : Promise.resolve(undefined);
  const nodeMemory = has('node_memory_working_set_bytes')
    ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(node_memory_working_set_bytes) by (node,instance)') : Promise.resolve(undefined);
  const [cpu, memory, nodesCpu, nodesMemory] = await Promise.all([podCpu, podMemory, nodeCpu, nodeMemory]);
  const usage: ResourceUsageMaps = { nodes: new Map(), pods: new Map() };
  const addPod = (result: PrometheusResult, field: 'cpuCores' | 'memoryBytes') => {
    const namespace = result.metric.namespace ?? '';
    const pod = result.metric.pod ?? '';
    const value = metricValue(result);
    if (!pod || value == null) return;
    addResourceUsage(usage.pods, `${namespace}/${pod}`, { [field]: value });
    // Observed-only mode creates synthetic pods from flow labels, so their
    // names do not necessarily match cAdvisor pod names. Keep a node-level
    // aggregate as a fallback; this also makes the cluster cards useful when
    // Prometheus is selected without the Kubernetes API.
    const node = result.metric.node ?? '';
    if (node) addResourceUsage(usage.nodes, node, { [field]: value });
  };
  const addNode = (result: PrometheusResult, field: 'cpuCores' | 'memoryBytes') => {
    const node = result.metric.node ?? result.metric.instance ?? '';
    const value = metricValue(result);
    if (!node || value == null) return;
    const current = usage.nodes.get(node);
    usage.nodes.set(node, { ...current, [field]: value });
  };
  for (const result of cpu?.data?.result ?? []) addPod(result, 'cpuCores');
  for (const result of memory?.data?.result ?? []) addPod(result, 'memoryBytes');
  for (const result of nodesCpu?.data?.result ?? []) addNode(result, 'cpuCores');
  for (const result of nodesMemory?.data?.result ?? []) addNode(result, 'memoryBytes');
  return usage;
}

function mergeResourceUsage(base: { nodes?: Map<string, ResourceUsage>; pods?: Map<string, ResourceUsage> } | undefined, extra: ResourceUsageMaps | undefined) {
  if (!extra) return base;
  const nodes = new Map(base?.nodes ?? []);
  const pods = new Map(base?.pods ?? []);
  // Prometheus is preferred when both sources are enabled; do not add the
  // same live usage sample to metrics.k8s.io values.
  for (const [key, value] of extra.nodes) nodes.set(key, { ...nodes.get(key), ...value });
  for (const [key, value] of extra.pods) pods.set(key, { ...pods.get(key), ...value });
  return { nodes, pods };
}

type HealthInputs = {
  nodes: KubernetesNode[];
  namespaces?: KubernetesNamespace[];
  pods: KubernetesPod[];
  workloads: Array<{ kind: WorkloadKind; items: KubernetesWorkload[] }>;
  services?: Array<KubernetesObject & { spec?: { type?: string; clusterIP?: string }; status?: { loadBalancer?: { ingress?: unknown[] } } }>;
  endpointSlices?: Array<KubernetesObject & { endpoints?: Array<{ conditions?: { ready?: boolean } }>; addressType?: string }>;
  pvc?: Array<KubernetesObject & { status?: { phase?: string } }>;
  events?: Array<KubernetesObject & { type?: string; reason?: string; message?: string; lastTimestamp?: string; eventTime?: string }>;
  routes?: Array<KubernetesObject & { spec?: { tls?: unknown }; status?: { ingress?: Array<{ conditions?: Array<{ type?: string; status?: string }> }> } }>;
  networkPolicies?: KubernetesNetworkPolicy[];
  pdb?: Array<KubernetesObject & { status?: { disruptionsAllowed?: number; currentHealthy?: number; desiredHealthy?: number } }>;
  jobs?: Array<KubernetesWorkload>;
  operators?: Array<KubernetesObject & { status?: { conditions?: Array<{ type?: string; status?: string }> } }>;
  hpas?: Array<KubernetesObject & { status?: { currentReplicas?: number; desiredReplicas?: number; currentMetrics?: unknown[] } }>;
  cronJobs?: Array<KubernetesWorkload>;
  dnsSignals?: { requests?: number; errors?: number; errorRate?: number };
  controlPlaneSignals?: { apiRequestRate?: number; apiErrorRate?: number; apiLatencyMs?: number };
  serviceAccounts?: KubernetesObject[];
  roleBindings?: KubernetesObject[];
  clusterRoleBindings?: KubernetesObject[];
  sccs?: KubernetesObject[];
  kubernetesVersion?: string;
  podRestarts?: Map<string, number>;
  podOoms?: Map<string, number>;
  nodeSignals?: Map<string, Pick<NonNullable<import('../models/topology').ClusterNode['health']>, 'load1' | 'cpuPercent' | 'memoryPercent' | 'diskPercent'>>;
};

type KubernetesNetworkPolicy = KubernetesObject & {
  metadata: NonNullable<KubernetesObject['metadata']>;
  spec?: {
    podSelector?: { matchLabels?: Record<string, string>; matchExpressions?: Array<{ key?: string; operator?: string; values?: string[] }> };
    policyTypes?: string[];
    ingress?: unknown[];
    egress?: unknown[];
  };
};

function policySelectsPod(policy: KubernetesNetworkPolicy, pod: KubernetesPod) {
  if (objectNamespace(policy) !== objectNamespace(pod)) return false;
  const selector = policy.spec?.podSelector;
  const labels = pod.metadata.labels ?? {};
  for (const [key, value] of Object.entries(selector?.matchLabels ?? {})) if (labels[key] !== value) return false;
  for (const expression of selector?.matchExpressions ?? []) {
    const key = expression.key ?? '';
    const values = expression.values ?? [];
    const present = Object.prototype.hasOwnProperty.call(labels, key);
    const matches = values.includes(labels[key] ?? '');
    if (expression.operator === 'Exists' && !present) return false;
    if (expression.operator === 'DoesNotExist' && present) return false;
    if (expression.operator === 'In' && !matches) return false;
    if (expression.operator === 'NotIn' && (!present || matches)) return false;
  }
  return true;
}

function workloadHealth(kind: WorkloadKind, item: KubernetesWorkload, restarts: Map<string, number>, ooms: Map<string, number>): import('../models/topology').WorkloadHealth {
  const status = item.status ?? {};
  const spec = item.spec ?? {};
  const numberValue = (...keys: string[]) => keys.map(key => status[key] ?? spec[key]).find(value => typeof value === 'number') as number | undefined;
  const desired = numberValue('replicas', 'desiredNumberScheduled', 'desiredScheduled', 'parallelism');
  const current = numberValue('replicas', 'currentNumberScheduled', 'currentScheduled', 'active');
  const available = numberValue('availableReplicas', 'numberAvailable', 'succeeded');
  const ready = numberValue('readyReplicas', 'numberReady');
  const unavailable = numberValue('unavailableReplicas', 'numberUnavailable');
  const namespace = objectNamespace(item);
  const name = objectName(item);
  const id = `${namespace}/${name}`;
  const workloadPods = [...restarts.entries()].filter(([key]) => key.startsWith(`${namespace}/`));
  const restartCount = workloadPods.reduce((sum, [, value]) => sum + value, 0);
  const healthy = (unavailable ?? 0) === 0 && (desired == null || (available ?? ready ?? current ?? 0) >= desired);
  return { id, namespace, name, kind, desired, current, available, ready, unavailable, restarts: restartCount || undefined, oomKills: ooms.get(id), healthy };
}

function buildClusterHealth(input: HealthInputs): ClusterHealth {
  const podHealth = input.pods.map(pod => {
    const namespace = objectNamespace(pod);
    const name = objectName(pod);
    const conditions = (pod as KubernetesPod & { status?: { conditions?: Array<{ type?: string; status?: string }>; containerStatuses?: Array<{ ready?: boolean; restartCount?: number; lastState?: { terminated?: { reason?: string; finishedAt?: string } } }> } }).status;
    const ready = conditions?.conditions?.find(condition => condition.type === 'Ready')?.status === 'True';
    const restarts = input.podRestarts?.get(`${namespace}/${name}`) ?? conditions?.containerStatuses?.reduce((sum, container) => sum + (container.restartCount ?? 0), 0) ?? 0;
    const reason = conditions?.containerStatuses?.map(container => container.lastState?.terminated?.reason).find(Boolean);
    return { ready, restarts, oom: input.podOoms?.get(`${namespace}/${name}`) ?? 0, reason };
  });
  const workloads = input.workloads.flatMap(({ kind, items }) => items.map(item => workloadHealth(kind, item, input.podRestarts ?? new Map(), input.podOoms ?? new Map())));
  const readyEndpoints = new Map<string, number>();
  for (const slice of input.endpointSlices ?? []) {
    const service = slice.metadata?.labels?.['kubernetes.io/service-name'];
    if (!service) continue;
    readyEndpoints.set(service, (readyEndpoints.get(service) ?? 0) + (slice.endpoints ?? []).filter(endpoint => endpoint.conditions?.ready !== false).length);
  }
  const services = input.services ?? [];
  const externalServices = services.filter(service => service.spec?.type === 'LoadBalancer' || service.spec?.type === 'NodePort' || service.spec?.type === 'ExternalName').length;
  const routes = input.routes ?? [];
  const admittedRoutes = routes.filter(route => route.status?.ingress?.some(ingress => ingress.conditions?.some(condition => condition.type === 'Admitted' && condition.status === 'True'))).length;
  const tlsRoutes = routes.filter(route => Boolean(route.spec?.tls)).length;
  const pvc = input.pvc ?? [];
  const warnings = (input.events ?? []).filter(event => event.type === 'Warning');
  const recentWarnings = warnings.slice(-20).map(event => ({ reason: event.reason, message: event.message, namespace: objectNamespace(event), name: objectName(event), lastTimestamp: event.lastTimestamp ?? event.eventTime }));
  const policyNamespaces = new Set((input.networkPolicies ?? []).map(policy => objectNamespace(policy)).filter(Boolean));
  const namespaceCount = input.namespaces?.length ?? new Set(input.pods.map(pod => objectNamespace(pod)).filter(Boolean)).size;
  const policyDetails = (input.networkPolicies ?? []).map(policy => {
    const spec = policy.spec ?? {};
    const types = spec.policyTypes ?? ['Ingress'];
    const ingressRules = spec.ingress?.length ?? 0;
    const egressRules = spec.egress?.length ?? 0;
    const defaultDenyIngress = types.includes('Ingress') && ingressRules === 0;
    const defaultDenyEgress = types.includes('Egress') && egressRules === 0;
    return { name: objectName(policy), namespace: objectNamespace(policy), selectedPods: input.pods.filter(pod => policySelectsPod(policy, pod)).length, ingressRules, egressRules, defaultDenyIngress, defaultDenyEgress };
  });
  const defaultDenyNamespaces = new Set(policyDetails.filter(policy => policy.defaultDenyIngress || policy.defaultDenyEgress).map(policy => policy.namespace));
  const pdb = input.pdb ?? [];
  const operators = input.operators;
  const hpas = input.hpas ?? [];
  const nodesWithTopology = input.nodes.filter(node => node.metadata.labels?.['topology.kubernetes.io/zone'] || node.metadata.labels?.['failure-domain.beta.kubernetes.io/zone']);
  const regions = new Set(input.nodes.map(node => node.metadata.labels?.['topology.kubernetes.io/region'] ?? node.metadata.labels?.['failure-domain.beta.kubernetes.io/region']).filter(Boolean));
  const failedPods = input.pods.filter(pod => ['Failed', 'Unknown'].includes(String((pod as KubernetesPod & { status?: { phase?: string } }).status?.phase))).length;
  const pendingPods = input.pods.filter(pod => String((pod as KubernetesPod & { status?: { phase?: string } }).status?.phase) === 'Pending').length;
  let requestedCpuCores = 0; let requestedMemoryBytes = 0; let podsWithRequests = 0; let overProvisionedPods = 0;
  let privilegedPods = 0; let hostNetworkPods = 0; let rootContainers = 0;
  for (const pod of input.pods) {
    const spec = pod.spec;
    if (spec?.hostNetwork) hostNetworkPods++;
    let hasRequests = false;
    for (const container of spec?.containers ?? []) {
      const cpu = parseQuantity(container.resources?.requests?.cpu); const memory = parseQuantity(container.resources?.requests?.memory);
      if (cpu != null) { requestedCpuCores += cpu; hasRequests = true; }
      if (memory != null) { requestedMemoryBytes += memory; hasRequests = true; }
      if (container.securityContext?.privileged) privilegedPods++;
      if (container.securityContext?.runAsUser === 0 || container.securityContext?.runAsNonRoot === false) rootContainers++;
    }
    if (hasRequests) podsWithRequests++; else if ((pod.status as { phase?: string } | undefined)?.phase === 'Running') overProvisionedPods++;
  }
  return {
    workloads, unhealthyWorkloads: workloads.filter(workload => !workload.healthy).length,
    restartingPods: podHealth.filter(pod => pod.restarts > 0).length,
    oomPods: podHealth.filter(pod => pod.oom > 0).length,
    notReadyPods: podHealth.filter(pod => !pod.ready).length,
    warningEvents: warnings.length, recentWarnings,
    services: { total: services.length, withoutReadyEndpoints: services.filter(service => !readyEndpoints.get(objectName(service))).length, external: externalServices },
    routes: { total: routes.length, admitted: admittedRoutes, rejected: Math.max(0, routes.length - admittedRoutes), tls: tlsRoutes },
    storage: { total: pvc.length, bound: pvc.filter(item => item.status?.phase === 'Bound').length, pending: pvc.filter(item => item.status?.phase === 'Pending').length, failed: pvc.filter(item => item.status?.phase === 'Failed').length },
    policies: {
      namespaces: namespaceCount, protectedNamespaces: policyNamespaces.size, total: input.networkPolicies?.length ?? 0,
      namespacesWithoutPolicy: Math.max(0, namespaceCount - policyNamespaces.size),
      defaultDenyNamespaces: defaultDenyNamespaces.size,
      defaultDenyIngressNamespaces: new Set(policyDetails.filter(policy => policy.defaultDenyIngress).map(policy => policy.namespace)).size,
      defaultDenyEgressNamespaces: new Set(policyDetails.filter(policy => policy.defaultDenyEgress).map(policy => policy.namespace)).size,
      selectedPods: policyDetails.reduce((sum, policy) => sum + policy.selectedPods, 0),
      unusedPolicies: policyDetails.filter(policy => policy.selectedPods === 0).length,
      details: policyDetails,
    },
    disruptionBudgets: { total: pdb.length, atRisk: pdb.filter(item => (item.status?.disruptionsAllowed ?? 0) === 0).length },
    jobs: { total: input.jobs?.length ?? 0, failed: input.jobs?.filter(item => Number(item.status?.failed ?? 0) > 0).length ?? 0, active: input.jobs?.filter(item => Number(item.status?.active ?? 0) > 0).length ?? 0 },
    operators: operators ? { total: operators.length, degraded: operators.filter(item => item.status?.conditions?.some(condition => condition.type === 'Degraded' && condition.status === 'True')).length, unavailable: operators.filter(item => item.status?.conditions?.some(condition => condition.type === 'Available' && condition.status !== 'True')).length } : undefined,
    scheduling: { unschedulableNodes: input.nodes.filter(node => node.spec?.unschedulable).length, zones: new Set(nodesWithTopology.map(node => node.metadata.labels?.['topology.kubernetes.io/zone'] ?? node.metadata.labels?.['failure-domain.beta.kubernetes.io/zone'])).size, regions: regions.size },
    autoscaling: { total: hpas.length, atLimit: hpas.filter(hpa => (hpa.status?.currentReplicas ?? 0) >= (hpa.status?.desiredReplicas ?? Number.MAX_SAFE_INTEGER)).length },
    cronJobs: { total: input.cronJobs?.length ?? 0, missedOrFailed: input.cronJobs?.filter(item => Number(item.status?.failed ?? 0) > 0).length ?? 0 },
    dns: input.dnsSignals,
    controlPlane: input.controlPlaneSignals,
    security: { serviceAccounts: input.serviceAccounts?.length ?? 0, roleBindings: input.roleBindings?.length ?? 0, clusterRoleBindings: input.clusterRoleBindings?.length ?? 0, sccs: input.sccs?.length },
    imagePullFailures: input.pods.filter(pod => {
      const statuses = (pod as KubernetesPod & { status?: { containerStatuses?: Array<{ state?: { waiting?: { reason?: string } } }> } }).status?.containerStatuses ?? [];
      return statuses.some(container => ['ImagePullBackOff', 'ErrImagePull', 'InvalidImageName'].includes(container.state?.waiting?.reason ?? ''));
    }).length,
    application: { servicesHealthy: services.filter(service => Boolean(readyEndpoints.get(objectName(service)))).length, servicesTotal: services.length, pendingPods, failedPods },
    efficiency: { requestedCpuCores, requestedMemoryBytes, podsWithRequests, overProvisionedPods },
    securityRisks: { privilegedPods, hostNetworkPods, rootContainers, namespacesWithoutPolicy: Math.max(0, namespaceCount - policyNamespaces.size) },
    lifecycle: input.kubernetesVersion ? { kubernetesVersion: input.kubernetesVersion } : undefined,
    podCount: input.pods.length,
  };
}

async function loadPrometheusHealthSignals(capabilities: KubernetesCapabilities): Promise<Pick<HealthInputs, 'podRestarts' | 'podOoms' | 'nodeSignals' | 'dnsSignals' | 'controlPlaneSignals'>> {
  if (!capabilities.prometheusApi) return {};
  const has = (name: string) => capabilities.prometheusMetrics.has(name);
  const [restarts, ooms, load, memory, disk, cpu, dnsRequests, dnsErrors, apiRequests, apiErrors, apiLatency] = await Promise.all([
    has('kube_pod_container_status_restarts_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(kube_pod_container_status_restarts_total) by (namespace,pod)') : Promise.resolve(undefined),
    has('container_oom_events_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(increase(container_oom_events_total[1h])) by (namespace,pod)') : Promise.resolve(undefined),
    has('node_load1') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'node_load1') : Promise.resolve(undefined),
    has('node_memory_MemAvailable_bytes') && has('node_memory_MemTotal_bytes') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', '100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)') : Promise.resolve(undefined),
    has('node_filesystem_avail_bytes') && has('node_filesystem_size_bytes') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', '100 * (1 - node_filesystem_avail_bytes{mountpoint="/",fstype!=""} / node_filesystem_size_bytes{mountpoint="/",fstype!=""})') : Promise.resolve(undefined),
    has('node_cpu_seconds_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', '100 * sum(rate(node_cpu_seconds_total{mode!="idle"}[5m])) by (instance) / count by (instance) (node_cpu_seconds_total{mode="idle"})') : Promise.resolve(undefined),
    has('coredns_dns_requests_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(coredns_dns_requests_total[5m]))') : Promise.resolve(undefined),
    has('coredns_dns_responses_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(coredns_dns_responses_total{rcode!="NOERROR"}[5m]))') : Promise.resolve(undefined),
    has('apiserver_request_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(apiserver_request_total[5m]))') : Promise.resolve(undefined),
    has('apiserver_request_total') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'sum(rate(apiserver_request_total{code=~"5.."}[5m]))') : Promise.resolve(undefined),
    has('apiserver_request_duration_seconds') ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', 'histogram_quantile(0.95, sum(rate(apiserver_request_duration_seconds_bucket[5m])) by (le))') : Promise.resolve(undefined),
  ]);
  const podRestarts = new Map<string, number>();
  for (const result of restarts?.data?.result ?? []) {
    const key = `${result.metric.namespace ?? ''}/${result.metric.pod ?? ''}`;
    const value = metricValue(result); if (key !== '/' && value != null) podRestarts.set(key, value);
  }
  const podOoms = new Map<string, number>();
  for (const result of ooms?.data?.result ?? []) {
    const key = `${result.metric.namespace ?? ''}/${result.metric.pod ?? ''}`;
    const value = metricValue(result); if (key !== '/' && value != null) podOoms.set(key, value);
  }
  const nodeSignals = new Map<string, Pick<NonNullable<import('../models/topology').ClusterNode['health']>, 'load1' | 'cpuPercent' | 'memoryPercent' | 'diskPercent'>>();
  for (const result of load?.data?.result ?? []) {
    const node = result.metric.node ?? result.metric.instance; const value = metricValue(result);
    if (node && value != null) nodeSignals.set(node, { ...nodeSignals.get(node), load1: value });
  }
  for (const result of memory?.data?.result ?? []) {
    const node = result.metric.node ?? result.metric.instance; const value = metricValue(result);
    if (node && value != null) nodeSignals.set(node, { ...nodeSignals.get(node), memoryPercent: value });
  }
  for (const result of disk?.data?.result ?? []) {
    const node = result.metric.node ?? result.metric.instance; const value = metricValue(result);
    if (node && value != null) nodeSignals.set(node, { ...nodeSignals.get(node), diskPercent: value });
  }
  for (const result of cpu?.data?.result ?? []) {
    const node = result.metric.node ?? result.metric.instance; const value = metricValue(result);
    if (node && value != null) nodeSignals.set(node, { ...nodeSignals.get(node), cpuPercent: value });
  }
  const scalar = (response?: PrometheusResponse) => metricValue(response?.data?.result?.[0] ?? { metric: {} });
  const dnsRequestRate = scalar(dnsRequests); const dnsErrorRate = scalar(dnsErrors);
  const apiRequestRate = scalar(apiRequests); const apiErrorRate = scalar(apiErrors); const apiLatencyMs = scalar(apiLatency);
  return {
    podRestarts, podOoms, nodeSignals,
    dnsSignals: dnsRequestRate == null && dnsErrorRate == null ? undefined : { requests: dnsRequestRate, errors: dnsErrorRate, errorRate: dnsRequestRate ? (dnsErrorRate ?? 0) / dnsRequestRate : undefined },
    controlPlaneSignals: apiRequestRate == null && apiErrorRate == null && apiLatencyMs == null ? undefined : { apiRequestRate, apiErrorRate, apiLatencyMs: apiLatencyMs == null ? undefined : apiLatencyMs * 1000 },
  };
}

export type ObservedInventory = {
  nodes: ClusterNode[];
  namespaces: string[];
  owners: WorkloadOwner[];
  placements: Placement[];
  pods: Pod[];
};
export type TelemetryLoadResult = { flows: TrafficFlow[]; externals: ExternalPeer[]; observed?: ObservedInventory; resourceUsage?: ResourceUsageMaps };

type ObservedBuilder = {
  nodes: Map<string, ClusterNode>;
  namespaces: Set<string>;
  owners: Map<string, WorkloadOwner>;
  placements: Map<string, Placement>;
  pods: Map<string, Pod>;
};

function observedPodId(ownerId: string, nodeName: string) {
  return `${ownerId}@${nodeName}/observed`;
}

function observedEndpoint(builder: ObservedBuilder, labels: Record<string, string>, side: 'Src' | 'Dst', namespace: string, ownerName?: string, ownerType?: string) {
  const nodeName = labelValue(labels, `${side}K8S_HostName`, `${side}K8S_Host`, `${side}Node`) ?? 'observed-node';
  const owner = ownerName ?? 'observed-workload';
  const ownerId = `${namespace}/${owner}`;
  const node: ClusterNode = builder.nodes.get(nodeName) ?? { id: nodeName, name: nodeName, zone: 'observed', region: 'observed' };
  builder.nodes.set(nodeName, node);
  builder.namespaces.add(namespace);
  builder.owners.set(ownerId, { id: ownerId, name: owner, namespace, kind: (ownerType as WorkloadKind | undefined) ?? 'Deployment' });
  const placementId = `${ownerId}@${nodeName}`;
  const existingPlacement = builder.placements.get(placementId);
  if (!existingPlacement) builder.placements.set(placementId, { id: placementId, ownerId, nodeId: nodeName, pods: 1 });
  const podId = observedPodId(ownerId, nodeName);
  if (!builder.pods.has(podId)) builder.pods.set(podId, { id: podId, name: owner, namespace, node: nodeName, ownerId, placementId, ip: labelValue(labels, `${side}Addr`, `${side}IP`, `${side}Ip`) ?? `observed-${nodeName}` });
  return { id: placementId, pod: builder.pods.get(podId)! };
}

function textArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => String(item)).filter(Boolean);
  if (value == null || value === '') return [];
  return [String(value)];
}

function tlsFromRecord(record: Record<string, unknown>): TlsDetails | undefined {
  // NetObserv has used a few names for these fields across collector
  // versions. Accept all known aliases so the UI remains useful during
  // upgrades and with Loki records from older collectors.
  const versions = textArray(record.TLSVersions ?? record.TLSVersion ?? record.TLSProtocol ?? record.TLSProtocols);
  const flags = textArray(record.TLSFlags ?? record.Flags);
  const groups = textArray(record.TLSGroups ?? record.TLSGroup ?? record.TLSCipher ?? record.TLSCiphers ?? record.TLSJA3 ?? record.TLSJA4);
  const packetTypes = textArray(record.TLSTypes ?? record.TLSPacketType ?? record.TLSPacketTypes ?? record.PacketType);
  if (!versions.length && !flags.length && !groups.length && !packetTypes.length) return undefined;
  return { versions, flags, groups, packetTypes };
}

function dnsNameFromRecord(record: Record<string, unknown>) {
  const names = textArray(record.Udns ?? record.DNSNames ?? record.DnsNames ?? record.DNSName ?? record.DnsName ?? record.QueryName)
    .map(name => name.trim()).filter(Boolean);
  return names[0];
}

function numberFromRecord(record: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function protocolName(value?: number) {
  if (value === 6) return 'TCP';
  if (value === 17) return 'UDP';
  if (value === 1) return 'ICMP';
  return value == null ? undefined : `Protocol ${value}`;
}

function lokiDetailsFromRecord(record: Record<string, unknown>): LokiFlowDetails | undefined {
  const details: LokiFlowDetails = {
    protocol: protocolName(numberFromRecord(record, 'Proto', 'Protocol')),
    sourcePort: numberFromRecord(record, 'SrcPort', 'SourcePort'),
    destinationPort: numberFromRecord(record, 'DstPort', 'DestinationPort'),
    bytes: numberFromRecord(record, 'Bytes', 'BytesTotal'),
    packets: numberFromRecord(record, 'Packets', 'PacketCount'),
    interfaces: textArray(record.Interfaces ?? record.Interface).filter(Boolean),
    networkNames: textArray(record.SrcK8S_NetworkName).concat(textArray(record.DstK8S_NetworkName)).filter(Boolean),
    flags: textArray(record.Flags ?? record.TCPFlags).filter(Boolean),
    dropCause: textArray(record.PktDropLatestDropCause ?? record.DropCause)[0],
    dropState: textArray(record.PktDropLatestState ?? record.DropState)[0],
    dscp: numberFromRecord(record, 'Dscp', 'DSCP'),
    rttMs: (() => { const ns = numberFromRecord(record, 'TimeFlowRttNs', 'FlowRttNs'); return ns == null ? undefined : ns / 1e6; })(),
  };
  if (!details.protocol && details.sourcePort == null && details.destinationPort == null && details.bytes == null && details.packets == null &&
    !details.interfaces.length && !details.networkNames.length && !details.flags.length && !details.dropCause && !details.dropState &&
    details.dscp == null && details.rttMs == null) return undefined;
  return details;
}

function mergeLokiDetails(a: LokiFlowDetails | undefined, b: LokiFlowDetails | undefined): LokiFlowDetails | undefined {
  if (!a) return b;
  if (!b) return a;
  const unique = (values: string[]) => [...new Set(values)];
  return {
    protocol: b.protocol ?? a.protocol, sourcePort: b.sourcePort ?? a.sourcePort, destinationPort: b.destinationPort ?? a.destinationPort,
    bytes: b.bytes ?? a.bytes, packets: b.packets ?? a.packets, interfaces: unique([...a.interfaces, ...b.interfaces]),
    networkNames: unique([...a.networkNames, ...b.networkNames]), flags: unique([...a.flags, ...b.flags]),
    dropCause: b.dropCause ?? a.dropCause, dropState: b.dropState ?? a.dropState, dscp: b.dscp ?? a.dscp, rttMs: b.rttMs ?? a.rttMs,
  };
}

function mergeTls(target: TlsDetails | undefined, next: TlsDetails | undefined): TlsDetails | undefined {
  if (!target) return next;
  if (!next) return target;
  const unique = (values: string[]) => [...new Set(values)];
  return {
    versions: unique([...target.versions, ...next.versions]),
    flags: unique([...target.flags, ...next.flags]),
    groups: unique([...target.groups, ...next.groups]),
    packetTypes: unique([...target.packetTypes, ...next.packetTypes]),
  };
}

function metricValue(result: PrometheusResult) {
  const value = result.value?.[1] ?? result.values?.at(-1)?.[1];
  const parsed = value == null ? undefined : Number(value);
  return parsed != null && Number.isFinite(parsed) ? parsed : undefined;
}

function labelValue(labels: Record<string, string>, ...names: string[]) {
  return names.map(name => labels[name]).find(value => value != null && value !== '');
}

type LabelEndpoint = { id?: string; pod?: Pod; external?: ExternalPeer };
function endpointFromLabels(snapshot: Topology, labels: Record<string, string>, side: 'Src' | 'Dst', builder?: ObservedBuilder): LabelEndpoint {
  const namespace = labelValue(labels, `${side}K8S_Namespace`);
  const ownerName = labelValue(labels, `${side}K8S_OwnerName`);
  const ownerType = labelValue(labels, `${side}K8S_OwnerType`);
  if (namespace && ownerName) {
    const owner = snapshot.ownerById.get(`${namespace}/${ownerName}`) ?? snapshot.owners.find(candidate => candidate.namespace === namespace && candidate.name === ownerName);
    if (owner) {
      const placement = snapshot.placementsFor(owner.id)[0];
      if (placement) return { id: placement.id, pod: snapshot.podsForOwner(owner.id)[0] };
    }
  }
  if (namespace) {
    const owner = snapshot.owners.find(candidate => candidate.namespace === namespace);
    if (owner) {
      const placement = snapshot.placementsFor(owner.id)[0];
      if (placement) return { id: placement.id, pod: snapshot.podsForOwner(owner.id)[0] };
    }
  }
  if (builder && namespace) return observedEndpoint(builder, labels, side, namespace, ownerName, ownerType);
  // Prefer the observed address for external peers. Hostnames can differ by
  // direction (or by node), which previously created duplicate "External"
  // sites for the same unknown peer. Missing addresses intentionally collapse
  // into one shared external traffic peer.
  // Loki and Prometheus have used a few spellings for the peer address. Keep
  // accepting them so a Loki-only external observation can upgrade the
  // generic metrics peer to an address-bearing external peer.
  const address = labelValue(labels, `${side}Addr`, `${side}IP`, `${side}Ip`, `${side}K8S_HostIP`);
  const host = labelValue(labels, `${side}K8S_HostName`, `${side}K8S_Name`, `${side}HostName`);
  const identity = address ?? 'unknown';
  const displayName = address ?? 'External traffic';
  return { external: { id: `external:${identity}`, name: displayName, category: 'External network', ip: address ?? host ?? 'external' } as ExternalPeer };
}

function buildNetobservQuery(metric: string) {
  const labels = 'SrcK8S_Namespace,SrcK8S_OwnerName,SrcK8S_OwnerType,SrcK8S_HostName,SrcAddr,DstK8S_Namespace,DstK8S_OwnerName,DstK8S_OwnerType,DstK8S_HostName,DstAddr,SrcK8S_Name,DstK8S_Name';
  return `sum(rate(${metric}[5m])) by (${labels})`;
}

function buildNetobservHistogramQuery(metric: string) {
  const labels = 'le,SrcK8S_Namespace,SrcK8S_OwnerName,SrcK8S_OwnerType,SrcK8S_HostName,SrcAddr,DstK8S_Namespace,DstK8S_OwnerName,DstK8S_OwnerType,DstK8S_HostName,DstAddr,SrcK8S_Name,DstK8S_Name';
  return `histogram_quantile(0.95, sum(rate(${metric}_bucket[5m])) by (${labels}))`;
}

export async function loadNetobservTelemetry(snapshot: Topology, capabilities: KubernetesCapabilities, options: { prometheus?: boolean; loki?: boolean; observed?: ObservedBuilder; lokiOnly?: boolean } = {}): Promise<TelemetryLoadResult> {
  const prometheusEnabled = options.prometheus !== false;
  const lokiEnabled = options.loki !== false;
  const lokiOnly = options.lokiOnly || (!prometheusEnabled && lokiEnabled);
  const resourceUsage = prometheusEnabled ? await loadPrometheusResourceUsage(capabilities) : undefined;
  if (!prometheusEnabled && !lokiEnabled && !options.lokiOnly) return { flows: [], externals: [], resourceUsage };
  if (!capabilities.netobserv && !lokiEnabled && !options.lokiOnly) return { flows: [], externals: [], resourceUsage };
  const trafficMetric = prometheusEnabled && (capabilities.prometheusMetrics.has('netobserv_workload_egress_bytes_total') ? 'netobserv_workload_egress_bytes_total' :
    capabilities.prometheusMetrics.has('netobserv_namespace_egress_bytes_total') ? 'netobserv_namespace_egress_bytes_total' : undefined);
  if (!trafficMetric && !lokiEnabled && !options.lokiOnly) return { flows: [], externals: [], resourceUsage };
  const hasMetric = (name: string) => prometheusEnabled && (capabilities.prometheusMetrics.has(name) || capabilities.prometheusMetrics.has(`${name}_bucket`));
  const metricChoice = (workload: string, namespace: string) => hasMetric(workload) ? workload : hasMetric(namespace) ? namespace : undefined;
  const dropMetric = metricChoice('netobserv_workload_drop_packets_total', 'netobserv_namespace_drop_packets_total');
  const latencyMetric = metricChoice('netobserv_workload_rtt_seconds', 'netobserv_namespace_rtt_seconds');
  const dnsMetric = metricChoice('netobserv_workload_dns_latency_seconds', 'netobserv_namespace_dns_latency_seconds');
  const dnsFlowMetric = metricChoice('netobserv_workload_dns_flows_total', 'netobserv_namespace_dns_flows_total');
  const externalEgressMetric = prometheusEnabled && capabilities.prometheusMetrics.has('netobserv_cluster_external_egress_bytes_total') ? 'netobserv_cluster_external_egress_bytes_total' : undefined;
  const externalIngressMetric = prometheusEnabled && capabilities.prometheusMetrics.has('netobserv_cluster_external_ingress_bytes_total') ? 'netobserv_cluster_external_ingress_bytes_total' : undefined;
  const [traffic, drops, latency, dns, dnsFlows, externalEgress, externalIngress, tlsLogs] = await Promise.all([
    trafficMetric ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(trafficMetric)) : Promise.resolve(undefined),
    dropMetric ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(dropMetric)) : Promise.resolve(undefined),
    latencyMetric ? capabilities.prometheusMetrics.has(`${latencyMetric}_bucket`) ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservHistogramQuery(latencyMetric)) : requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(latencyMetric)) : Promise.resolve(undefined),
    dnsMetric ? capabilities.prometheusMetrics.has(`${dnsMetric}_bucket`) ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservHistogramQuery(dnsMetric)) : requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(dnsMetric)) : Promise.resolve(undefined),
    dnsFlowMetric ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(dnsFlowMetric)) : Promise.resolve(undefined),
    externalEgressMetric ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(externalEgressMetric)) : Promise.resolve(undefined),
    externalIngressMetric ? requestPrometheusOptional<PrometheusResponse>('/api/v1/query', buildNetobservQuery(externalIngressMetric)) : Promise.resolve(undefined),
    !lokiEnabled ? Promise.resolve(undefined) : requestLokiOptional<LokiResponse>('/loki/api/v1/query_range', {
      // Read flow records rather than only TLS records: Loki may be the only
      // source carrying an external SrcAddr/DstAddr for an otherwise generic
      // Prometheus peer. The bounded result keeps this enrichment cheap.
      query: '{service_name="netobserv-flowcollector"}',
      limit: '5000', direction: 'backward',
    }),
  ]);
  const byPair = new Map<string, TrafficFlow>();
  const externals = new Map<string, ExternalPeer>();
  function addResult(result: PrometheusResult, kind: 'traffic' | 'drops' | 'latency' | 'dns' | 'dns-count') {
    const source = endpointFromLabels(snapshot, result.metric, 'Src', options.observed);
    const destination = endpointFromLabels(snapshot, result.metric, 'Dst', options.observed);
    const sourceId = source.pod?.placementId ?? source.external?.id;
    const destinationId = destination.pod?.placementId ?? destination.external?.id;
    if (!sourceId || !destinationId) return;
    if (source.external) externals.set(source.external.id, source.external);
    if (destination.external) externals.set(destination.external.id, destination.external);
    const key = `${sourceId}\u0000${destinationId}`;
    const existing = byPair.get(key) ?? {
      id: `netobserv-${byPair.size + 1}`, source: sourceId, destination: destinationId,
      sourcePodId: source.pod?.id, destinationPodId: destination.pod?.id,
      sourceIp: source.pod?.ip ?? source.external?.ip ?? '', destinationIp: destination.pod?.ip ?? destination.external?.ip ?? '',
      mbps: 0, drops: 0, rttMs: null, rttSamples: 0,
    };
    const value = metricValue(result);
    if (value == null) return;
    if (kind === 'traffic') existing.mbps = value * 8 / 1e6;
    if (kind === 'drops') existing.drops = value;
    if (kind === 'latency') { existing.rttMs = value * 1000; existing.rttSamples = 1; }
    if (kind === 'dns') existing.dns = { responseCode: 'UNKNOWN', latencyMs: value * 1000 };
    if (kind === 'dns-count') existing.dns = { responseCode: 'UNKNOWN', latencyMs: existing.dns?.latencyMs ?? null };
    byPair.set(key, existing);
  }
  for (const result of traffic?.data?.result ?? []) addResult(result, 'traffic');
  for (const result of drops?.data?.result ?? []) addResult(result, 'drops');
  for (const result of latency?.data?.result ?? []) addResult(result, 'latency');
  for (const result of dns?.data?.result ?? []) addResult(result, 'dns');
  for (const result of dnsFlows?.data?.result ?? []) addResult(result, 'dns-count');
  for (const result of externalEgress?.data?.result ?? []) addResult(result, 'traffic');
  for (const result of externalIngress?.data?.result ?? []) addResult(result, 'traffic');
  // Loki carries the packet-level TLS observations. Enrich only an existing
  // metric flow so permissions or a short Loki retention window can never
  // create phantom routes in the topology.
  for (const result of tlsLogs?.data?.result ?? []) {
    const labels = { ...(result.stream ?? {}) } as Record<string, string>;
    for (const [timestamp, line] of result.values ?? []) {
      void timestamp;
      let record: Record<string, unknown>;
      try { record = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      Object.assign(labels, Object.fromEntries(Object.entries(record).filter(([, value]) => typeof value === 'string')));
      const source = endpointFromLabels(snapshot, { ...labels, ...record } as Record<string, string>, 'Src', options.observed);
      const destination = endpointFromLabels(snapshot, { ...labels, ...record } as Record<string, string>, 'Dst', options.observed);
      const sourceId = source.pod?.placementId ?? source.external?.id;
      const destinationId = destination.pod?.placementId ?? destination.external?.id;
      if (!sourceId || !destinationId) continue;
      if (source.external) externals.set(source.external.id, source.external);
      if (destination.external) externals.set(destination.external.id, destination.external);
      const exactKey = `${sourceId}\u0000${destinationId}`;
      // Metrics can only expose the single generic external peer while Loki
      // has the real address. Match that Loki record to the existing route by
      // its internal endpoint and transparently re-key the route to the
      // address-bearing peer.
      let flowKey = exactKey;
      let flow = byPair.get(flowKey);
      if (!flow) {
        const candidate = [...byPair.entries()].find(([key, candidateFlow]) => {
          const [candidateSource, candidateDestination] = key.split('\u0000');
          const sourceMatches = source.external ? candidateSource === 'external:unknown' : candidateSource === sourceId;
          const destinationMatches = destination.external ? candidateDestination === 'external:unknown' : candidateDestination === destinationId;
          return sourceMatches && destinationMatches;
        });
        if (candidate) {
          flowKey = candidate[0];
          flow = candidate[1];
          if (flowKey !== exactKey && (source.external || destination.external)) {
            byPair.delete(flowKey);
            flow.source = sourceId;
            flow.destination = destinationId;
            if (source.external) flow.sourceIp = source.external.ip;
            if (destination.external) flow.destinationIp = destination.external.ip;
            byPair.set(exactKey, flow);
          }
        }
      }
      if (!flow && lokiOnly) {
        const loki = lokiDetailsFromRecord(record);
        flow = {
          id: `loki-${byPair.size + 1}`, source: sourceId, destination: destinationId,
          sourcePodId: source.pod?.id, destinationPodId: destination.pod?.id,
          sourceIp: source.pod?.ip ?? source.external?.ip ?? '', destinationIp: destination.pod?.ip ?? destination.external?.ip ?? '',
          mbps: 0, drops: loki?.dropCause || loki?.dropState ? 1 : 0, rttMs: loki?.rttMs ?? null, rttSamples: loki?.rttMs == null ? 0 : 1,
        } as TrafficFlow;
        byPair.set(exactKey, flow);
      }
      if (flow) {
        flow.tls = mergeTls(flow.tls, tlsFromRecord(record));
        const dnsName = dnsNameFromRecord(record);
        const dnsResponseCode = textArray(record.DNSResponseCode ?? record.DnsResponseCode ?? record.DNSResponse ?? record.DnsResponseCode)[0];
        const dnsQueryType = textArray(record.DNSQueryType ?? record.DnsQueryType ?? record.QueryType)[0];
        if (dnsName || dnsResponseCode || dnsQueryType) flow.dns = {
          responseCode: dnsResponseCode ?? flow.dns?.responseCode ?? 'UNKNOWN', latencyMs: flow.dns?.latencyMs ?? null,
          name: dnsName ?? flow.dns?.name, queryType: dnsQueryType ?? flow.dns?.queryType,
        };
        flow.loki = mergeLokiDetails(flow.loki, lokiDetailsFromRecord(record));
      }
    }
  }
  const flows = [...byPair.values()];
  const usedExternalIds = new Set(flows.flatMap(flow => [flow.source, flow.destination]));
  return { flows, externals: [...externals.entries()]
    .filter(([id]) => usedExternalIds.has(id))
    .map(([, peer]) => peer), resourceUsage, observed: options.observed ? {
      nodes: [...options.observed.nodes.values()], namespaces: [...options.observed.namespaces], owners: [...options.observed.owners.values()],
      placements: [...options.observed.placements.values()], pods: [...options.observed.pods.values()],
    } : undefined };
}

function discoveryResources(value: { resources?: Array<{ name?: string }> } | undefined) {
  return value?.resources?.map(resource => resource.name).filter((name): name is string => Boolean(name)) ?? [];
}

export async function detectKubernetesCapabilities(): Promise<KubernetesCapabilities> {
  const [version, core, groups] = await Promise.all([
    requestOptional<{ gitVersion?: string }>('/version'),
    requestOptional<{ resources?: Array<{ name?: string }> }>('/api/v1'),
    requestOptional<{ groups?: Array<{ name?: string; preferredVersion?: { groupVersion?: string } }> }>('/apis'),
  ]);
  const resources = new Set<string>([
    ...discoveryResources(core),
    ...(groups?.groups ?? []).map(group => group.name).filter((name): name is string => Boolean(name)),
  ]);
  // Prefer the version advertised by API discovery. Some clusters (including
  // OpenShift's metrics-server) only expose v1beta1; probing v1 first creates
  // a noisy, avoidable 404 in the browser even though metrics are available.
  const metricsGroup = groups?.groups?.find(group => group.name === 'metrics.k8s.io');
  const preferredMetricsVersion = metricsGroup?.preferredVersion?.groupVersion?.split('/')[1];
  const metricsVersion = await (resources.has('metrics.k8s.io')
    ? (preferredMetricsVersion
      ? (requestOptional(`/apis/metrics.k8s.io/${preferredMetricsVersion}`).then(value => value ? preferredMetricsVersion : undefined))
      : requestOptional('/apis/metrics.k8s.io/v1').then(value => value ? 'v1' : requestOptional('/apis/metrics.k8s.io/v1beta1').then(fallback => fallback ? 'v1beta1' : undefined)))
    : Promise.resolve(undefined));
  // Capability discovery must remain independent from the selected telemetry
  // sources. Otherwise disabling Prometheus makes its checkbox look
  // unavailable after the reload, preventing the user from enabling it again.
  // The selected-source flags still control the actual telemetry queries in
  // loadNetobservTelemetry below.
  const prometheusNames = await requestPrometheusOptional<{ status?: string; data?: string[] }>('/api/v1/label/__name__/values');
  const prometheusMetrics = new Set(prometheusNames?.data ?? []);
  const lokiApi = Boolean(await requestLokiOptional('/loki/api/v1/status/buildinfo', {}));
  return {
    kubernetesApi: Boolean(version && core),
    kubernetesVersion: version?.gitVersion,
    metricsApi: Boolean(metricsVersion),
    metricsApiVersion: metricsVersion,
    resources,
    prometheusApi: Boolean(prometheusNames),
    prometheusMetrics,
    netobserv: [...prometheusMetrics].some(name => name.startsWith('netobserv_')), lokiApi,
  };
}

export async function detectPrometheusCapabilities(): Promise<KubernetesCapabilities> {
  const prometheusNames = await requestPrometheusOptional<{ status?: string; data?: string[] }>('/api/v1/label/__name__/values');
  const prometheusMetrics = new Set(prometheusNames?.data ?? []);
  return {
    kubernetesApi: false, metricsApi: false, resources: new Set(), prometheusApi: Boolean(prometheusNames), prometheusMetrics,
    netobserv: [...prometheusMetrics].some(name => name.startsWith('netobserv_')),
  };
}

export async function loadKubernetesSnapshot(options: KubernetesLoadOptions = {}): Promise<KubernetesLoadResult> {
  const report = options.onQueryProgress;
  const query = (id: string, source: QueryProgress['source'], label: string, status: QueryProgress['status']) => report?.({ id, source, label, status });
  const phases: QueryProgress[] = [
    { id: 'kubernetes-discovery', source: 'kubernetes', label: 'Discover Kubernetes and metrics APIs', status: 'pending' },
    { id: 'kubernetes-inventory', source: 'kubernetes', label: 'Load nodes, namespaces, pods and owners', status: 'pending' },
    { id: 'kubernetes-usage', source: 'kubernetes', label: 'Load CPU and memory usage', status: 'pending' },
    ...(options.prometheus === false ? [] : [{ id: 'prometheus-telemetry', source: 'prometheus' as const, label: 'Query Prometheus / NetObserv metrics', status: 'pending' as const }]),
    ...(options.loki === false ? [] : [{ id: 'loki-telemetry', source: 'loki' as const, label: 'Query Loki / NetObserv records', status: 'pending' as const }]),
  ];
  phases.forEach(item => report?.(item));
  query('kubernetes-discovery', 'kubernetes', 'Discover Kubernetes and metrics APIs', 'running');
  let capabilities: KubernetesCapabilities;
  try {
    capabilities = await detectKubernetesCapabilities();
    query('kubernetes-discovery', 'kubernetes', 'Discover Kubernetes and metrics APIs', 'done');
  } catch (error) {
    query('kubernetes-discovery', 'kubernetes', 'Discover Kubernetes and metrics APIs', 'error');
    throw error;
  }
  if (!capabilities.kubernetesApi) throw new Error('Kubernetes API is unavailable or not authorized');
  query('kubernetes-inventory', 'kubernetes', 'Load nodes, namespaces, pods and owners', 'running');
  query('kubernetes-usage', 'kubernetes', 'Load CPU and memory usage', 'running');
  const [nodes, namespaces, pods, usage] = await Promise.all([
    requestKubernetesList<KubernetesNode>('/api/v1/nodes'),
    requestKubernetesList<KubernetesNamespace>('/api/v1/namespaces'),
    requestKubernetesList<KubernetesPod>('/api/v1/pods'),
    loadResourceUsage(capabilities.metricsApiVersion),
  ]);
  const workloadRequests: Array<Promise<KubernetesList<KubernetesWorkload> | undefined>> = [
    requestOptional('/apis/apps/v1/deployments'),
    requestOptional('/apis/apps/v1/daemonsets'),
    requestOptional('/apis/apps/v1/statefulsets'),
    requestOptional('/apis/apps/v1/replicasets'),
    requestOptional('/apis/batch/v1/jobs'),
    requestOptional('/apis/batch/v1/cronjobs'),
  ];
  const workloadKinds: WorkloadKind[] = ['Deployment', 'DaemonSet', 'StatefulSet', 'ReplicaSet', 'Job', 'CronJob'];
  const workloadResults = await Promise.all(workloadRequests);
  const workloads = workloadResults.flatMap((result, index) => result ? [{ kind: workloadKinds[index], items: result.items ?? [] }] : []);
  const [services, endpointSlices, pvc, events, routes, networkPolicies, pdb, operators, hpas, serviceAccounts, roleBindings, clusterRoleBindings, sccs] = await Promise.all([
    requestOptional<KubernetesList<KubernetesObject & { spec?: { type?: string; clusterIP?: string }; status?: { loadBalancer?: { ingress?: unknown[] } } }>>('/api/v1/services'),
    requestOptional<KubernetesList<KubernetesObject & { endpoints?: Array<{ conditions?: { ready?: boolean } }>; addressType?: string }>>('/apis/discovery.k8s.io/v1/endpointslices'),
    requestOptional<KubernetesList<KubernetesObject & { status?: { phase?: string } }>>('/api/v1/persistentvolumeclaims'),
    requestOptional<KubernetesList<KubernetesObject & { type?: string; reason?: string; message?: string; lastTimestamp?: string; eventTime?: string }>>('/api/v1/events'),
    requestOptional<KubernetesList<KubernetesObject & { spec?: { tls?: unknown }; status?: { ingress?: Array<{ conditions?: Array<{ type?: string; status?: string }> }> } }>>('/apis/route.openshift.io/v1/routes'),
    requestOptional<KubernetesList<KubernetesNetworkPolicy>>('/apis/networking.k8s.io/v1/networkpolicies'),
    requestOptional<KubernetesList<KubernetesObject & { status?: { disruptionsAllowed?: number; currentHealthy?: number; desiredHealthy?: number } }>>('/apis/policy/v1/poddisruptionbudgets'),
    requestOptional<KubernetesList<KubernetesObject & { status?: { conditions?: Array<{ type?: string; status?: string }> } }>>('/apis/config.openshift.io/v1/clusteroperators'),
    requestOptional<KubernetesList<KubernetesObject & { status?: { currentReplicas?: number; desiredReplicas?: number; currentMetrics?: unknown[] } }>>('/apis/autoscaling/v2/horizontalpodautoscalers'),
    requestOptional<KubernetesList<KubernetesObject>>('/api/v1/serviceaccounts'),
    requestOptional<KubernetesList<KubernetesObject>>('/apis/rbac.authorization.k8s.io/v1/rolebindings'),
    requestOptional<KubernetesList<KubernetesObject>>('/apis/rbac.authorization.k8s.io/v1/clusterrolebindings'),
    requestOptional<KubernetesList<KubernetesObject>>('/apis/security.openshift.io/v1/securitycontextconstraints'),
  ]);
  query('kubernetes-inventory', 'kubernetes', 'Load nodes, namespaces, pods and owners', 'done');
  query('kubernetes-usage', 'kubernetes', 'Load CPU and memory usage', 'done');
  const healthSignals = options.prometheus === false ? {} : await loadPrometheusHealthSignals(capabilities);
  const input = { nodes: nodes.items ?? [], namespaces: namespaces.items ?? [], pods: pods.items ?? [], workloads, usage };
  const baseSnapshot = buildTopologyFromKubernetes(input);
  if (options.prometheus !== false) query('prometheus-telemetry', 'prometheus', 'Query Prometheus / NetObserv metrics', 'running');
  if (options.loki !== false) query('loki-telemetry', 'loki', 'Query Loki / NetObserv records', 'running');
  const telemetry = await loadNetobservTelemetry(baseSnapshot, capabilities, { prometheus: options.prometheus, loki: options.loki });
  if (options.prometheus !== false) query('prometheus-telemetry', 'prometheus', 'Query Prometheus / NetObserv metrics', 'done');
  if (options.loki !== false) query('loki-telemetry', 'loki', 'Query Loki / NetObserv records', 'done');
  // External peers are discovered from telemetry, so validate flows only
  // after rebuilding the inventory with those peers included. Validating
  // against baseSnapshot silently discarded every ingress/egress flow.
  const snapshot = buildTopologyFromKubernetes({ ...input, usage: mergeResourceUsage(input.usage, telemetry.resourceUsage), externals: telemetry.externals,
    health: buildClusterHealth({ nodes: nodes.items ?? [], namespaces: namespaces.items ?? [], pods: pods.items ?? [], workloads, services: services?.items, endpointSlices: endpointSlices?.items,
      pvc: pvc?.items, events: events?.items, routes: routes?.items, networkPolicies: networkPolicies?.items, pdb: pdb?.items,
      jobs: workloadResults[4]?.items, cronJobs: workloadResults[5]?.items, operators: operators?.items, hpas: hpas?.items,
      serviceAccounts: serviceAccounts?.items, roleBindings: roleBindings?.items, clusterRoleBindings: clusterRoleBindings?.items, sccs: sccs?.items,
      kubernetesVersion: capabilities.kubernetesVersion, podRestarts: healthSignals.podRestarts, podOoms: healthSignals.podOoms, dnsSignals: healthSignals.dnsSignals, controlPlaneSignals: healthSignals.controlPlaneSignals }), });
  for (const node of snapshot.nodes) {
    const signals = healthSignals.nodeSignals?.get(node.name);
    if (signals) node.health = { ...node.health, ...signals, podCount: snapshot.podsForNode(node.name).length };
    else if (node.health) node.health = { ...node.health, podCount: snapshot.podsForNode(node.name).length };
  }
  for (const pod of snapshot.pods) {
    const key = `${pod.namespace}/${pod.name}`;
    const restarts = healthSignals.podRestarts?.get(key);
    const oomKills = healthSignals.podOoms?.get(key);
    const source = (pods.items ?? []).find(item => objectName(item) === pod.name && objectNamespace(item) === pod.namespace);
    const statuses = (source as KubernetesPod & { status?: { conditions?: Array<{ type?: string; status?: string }>; containerStatuses?: Array<{ lastState?: { terminated?: { reason?: string } } }> } } | undefined)?.status;
    const ready = statuses?.conditions?.find(condition => condition.type === 'Ready')?.status;
    const reason = statuses?.containerStatuses?.map(container => container.lastState?.terminated?.reason).find(Boolean);
    if (restarts != null || oomKills != null || ready != null || reason) pod.health = { ready: ready == null ? undefined : ready === 'True', restarts, oomKills, reason };
  }
  const validFlows = telemetry.flows.filter(flow => Boolean(snapshot.endpoint(flow.source) && snapshot.endpoint(flow.destination)));
  return {
    snapshot: { ...snapshot, flows: validFlows },
    capabilities,
  };
}

export async function loadObservedSnapshot(source: 'prometheus' | 'loki' | 'combined', options: { onQueryProgress?: (query: QueryProgress) => void } = {}): Promise<KubernetesLoadResult> {
  const report = options.onQueryProgress;
  const phases: QueryProgress[] = [
    ...(source === 'loki' ? [] : [{ id: 'prometheus-telemetry', source: 'prometheus' as const, label: 'Query Prometheus / NetObserv metrics', status: 'pending' as const }]),
    ...(source === 'prometheus' ? [] : [{ id: 'loki-telemetry', source: 'loki' as const, label: 'Query Loki / NetObserv records', status: 'pending' as const }]),
  ];
  phases.forEach(item => report?.(item));
  // Even in Loki-only mode, probe Prometheus capabilities so the user can
  // re-enable Prometheus from the datasource dialog after the reload. The
  // source selection below still prevents Prometheus telemetry queries.
  const detectedCapabilities = await detectPrometheusCapabilities();
  const capabilities = source === 'loki'
    ? { ...detectedCapabilities, kubernetesApi: false, metricsApi: false, lokiApi: true }
    : detectedCapabilities;
  if (source !== 'loki') report?.({ id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'running' });
  if (source !== 'prometheus') report?.({ id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'running' });
  const observed: ObservedBuilder = { nodes: new Map(), namespaces: new Set(), owners: new Map(), placements: new Map(), pods: new Map() };
  const emptySnapshot = { ...createInventory({ nodes: [], namespaceNames: [], owners: [], placements: [], externals: [] }), flows: [] };
  const telemetry = await loadNetobservTelemetry(emptySnapshot, capabilities, { prometheus: source !== 'loki', observed, loki: source !== 'prometheus', lokiOnly: source === 'loki' });
  if (source !== 'loki') report?.({ id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'done' });
  if (source !== 'prometheus') report?.({ id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'done' });
  const observedInventory = telemetry.observed ?? { nodes: [], namespaces: [], owners: [], placements: [], pods: [] };
  const inventory = {
    ...observedInventory,
    nodes: observedInventory.nodes.map(node => ({ ...node, ...(telemetry.resourceUsage?.nodes.get(node.name) ?? {}) })),
    pods: observedInventory.pods.map(pod => ({ ...pod, ...(telemetry.resourceUsage?.pods.get(`${pod.namespace}/${pod.name}`) ?? {}) })),
  };
  const snapshot = createInventory({ ...inventory, namespaceNames: inventory.namespaces, standalonePods: inventory.pods.filter(pod => !pod.ownerId), externals: telemetry.externals });
  const validFlows = telemetry.flows.filter(flow => Boolean(snapshot.endpoint(flow.source) && snapshot.endpoint(flow.destination)));
  return { snapshot: { ...snapshot, flows: validFlows }, capabilities };
}

export function kubernetesDataSourceEnabled() {
  return import.meta.env.VITE_DATA_SOURCE === 'kubernetes';
}
