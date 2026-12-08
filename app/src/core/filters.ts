import type { ClusterNode, FlowSide, Pod, Topology, TrafficFlow, WorkloadOwner } from '../models/topology';

const endpointLabels = { node: 'Node', region: 'Region', zone: 'Zone', namespace: 'Namespace', owner: 'Owner', 'owner-kind': 'Owner kind', pod: 'Pod', ip: 'IP address' };
const flowLabels = {
  direction: 'Direction', 'dns-response': 'DNS response', protocol: 'Protocol', port: 'Port',
  'dns-name': 'DNS name', 'dns-error': 'DNS error', drops: 'Packet drops', 'drop-cause': 'Drop cause',
  'tls-version': 'TLS version', 'tls-message': 'TLS message', interface: 'Network interface',
};
type EndpointFilterKind = keyof typeof endpointLabels;
type FlowFilterKind = keyof typeof flowLabels;
type FilterKind = EndpointFilterKind | FlowFilterKind;
type FilterValue = {
  id: string;
  name: string;
  detail: string;
};
type EndpointFilter = FilterValue & { kind: EndpointFilterKind; side?: FlowSide };
type InventoryFilter = EndpointFilter & { side?: undefined };
type FlowFilter = FilterValue & { kind: FlowFilterKind; side?: never };
export type FilterOption = EndpointFilter | FlowFilter;

export const filterKindNames: Record<FilterKind, string> = { ...endpointLabels, ...flowLabels };

function filterCategory(kind: FilterKind) {
  return kind === 'pod' || kind === 'ip' ? 'resource' : kind;
}

export function filterKey(filter: FilterOption) {
  const category = filterCategory(filter.kind);
  return filter.side ? `${filter.side}:${category}` : category;
}

export function filterLabel(filter: FilterOption) {
  const label = filterKindNames[filter.kind];
  if (!filter.side) return label;
  const side = filter.side === 'source' ? 'Source' : 'Destination';
  return `${side} ${filter.kind === 'ip' ? label : label.toLowerCase()}`;
}

function isFlowFilter(filter: FilterOption): filter is FlowFilter {
  return Object.hasOwn(flowLabels, filter.kind);
}

function isDnsError(flow: TrafficFlow) {
  const response = flow.dns?.responseCode?.toUpperCase();
  return Boolean(flow.dns && response && !['NOERROR', 'OK', 'UNKNOWN'].includes(response));
}

export function isInventoryFilter(filter: FilterOption): filter is InventoryFilter {
  return !filter.side && !isFlowFilter(filter);
}

export function nodeOption(node: ClusterNode): EndpointFilter {
  return { kind: 'node', id: node.id, name: node.name, detail: node.zone };
}

export function regionOption(region: string): EndpointFilter {
  return { kind: 'region', id: region, name: region, detail: 'Node region' };
}

export function zoneOption(zone: string): EndpointFilter {
  return { kind: 'zone', id: zone, name: zone, detail: 'Node zone' };
}

export function podOption(pod: Pod): EndpointFilter {
  return { kind: 'pod', id: pod.id, name: pod.name, detail: `${pod.namespace} · ${pod.node} · ${pod.ip}` };
}

export function ownerOption(owner: WorkloadOwner): EndpointFilter {
  return { kind: 'owner', id: owner.id, name: owner.name, detail: `${owner.namespace} · ${owner.kind}` };
}

export function ownerKindOption(kind: WorkloadOwner['kind']): EndpointFilter {
  return { kind: 'owner-kind', id: kind, name: kind, detail: 'Workload owner kind' };
}

export function searchOptions(snapshot: Topology): FilterOption[] {
  const options: FilterOption[] = [
    ...snapshot.nodes.map(nodeOption),
    ...[...new Set(snapshot.nodes.map(node => node.region).filter((region): region is string => Boolean(region)))].map(regionOption),
    ...[...new Set(snapshot.nodes.map(node => node.zone))].map(zoneOption),
    ...snapshot.namespaces.map(namespace => ({ kind: 'namespace' as const, id: namespace.name, name: namespace.name,
      detail: `${namespace.pods} ${namespace.pods === 1 ? 'pod' : 'pods'}` })),
    ...snapshot.owners.map(ownerOption),
    ...snapshot.pods.map(podOption),
  ];
  const addresses = new Map(snapshot.externals.map(peer => [peer.ip, peer.name]));
  for (const flow of snapshot.flows) {
    for (const side of ['source', 'destination'] as const) {
      const ip = flow[`${side}Ip`];
      const id = flow[`${side}PodId`];
      if ((!id || snapshot.podById.get(id)?.ip !== ip) && !addresses.has(ip)) addresses.set(ip, 'Observed endpoint');
    }
  }
  for (const [ip, detail] of addresses) options.push({ kind: 'ip', id: ip, name: ip, detail });

  // Flow facets are first-class global filters too. Keep one option per
  // value, with a count in the detail text, so the autocomplete stays useful
  // even on clusters with thousands of flows.
  const facets = new Map<string, { kind: FlowFilterKind; id: string; name: string; count: number }>();
  const addFacet = (kind: FlowFilterKind, id: string | undefined, name = id) => {
    if (!id || !name) return;
    const key = `${kind}:${id}`;
    const current = facets.get(key);
    if (current) current.count += 1;
    else facets.set(key, { kind, id, name, count: 1 });
  };
  for (const flow of snapshot.flows) {
    addFacet('protocol', flow.loki?.protocol);
    addFacet('port', flow.loki?.sourcePort == null ? undefined : String(flow.loki.sourcePort), flow.loki?.sourcePort == null ? undefined : `Port ${flow.loki.sourcePort}`);
    addFacet('port', flow.loki?.destinationPort == null ? undefined : String(flow.loki.destinationPort), flow.loki?.destinationPort == null ? undefined : `Port ${flow.loki.destinationPort}`);
    addFacet('dns-name', flow.dns?.name);
    addFacet('dns-response', flow.dns?.responseCode);
    if (isDnsError(flow)) addFacet('dns-error', 'error', 'DNS errors');
    if (flow.drops > 0) addFacet('drops', 'observed', 'Packet drops observed');
    addFacet('drop-cause', flow.loki?.dropCause);
    addFacet('tls-version', flow.tls?.versions[0]);
    for (const message of flow.tls?.packetTypes ?? []) addFacet('tls-message', message, `TLS ${message}`);
    for (const networkInterface of flow.loki?.interfaces ?? []) addFacet('interface', networkInterface);
  }
  for (const facet of facets.values()) options.push({ kind: facet.kind, id: facet.id,
    name: facet.name, detail: `Observed on ${facet.count} ${facet.count === 1 ? 'flow' : 'flows'}` });
  return options;
}

function matchesEndpoint(snapshot: Topology, filter: EndpointFilter, peer: ReturnType<Topology['endpoint']>, podId: string | undefined, ip: string) {
  switch (filter.kind) {
    case 'pod': return podId === filter.id;
    case 'ip': return ip === filter.id;
    case 'node': return (peer.kind === 'workload' ? peer.nodeId : 'external') === filter.id;
    case 'region': return peer.kind === 'workload' && snapshot.nodeById.get(peer.nodeId)?.region === filter.id;
    case 'zone': return peer.kind === 'workload' && snapshot.nodeById.get(peer.nodeId)?.zone === filter.id;
    case 'namespace': return peer.kind === 'workload' && peer.namespace === filter.id;
    case 'owner': return peer.kind === 'workload' && peer.ownerId === filter.id;
    case 'owner-kind': return peer.kind === 'workload' && snapshot.ownerById.get(peer.ownerId)?.kind === filter.id;
  }
}

function matchesFlowField(snapshot: Topology, flow: TrafficFlow, filter: FlowFilter) {
  switch (filter.kind) {
    case 'direction': return snapshot.flowDirection(flow) === filter.id;
    case 'dns-response': return flow.dns?.responseCode === filter.id;
    case 'protocol': return flow.loki?.protocol === filter.id;
    case 'port': return String(flow.loki?.sourcePort ?? '') === filter.id || String(flow.loki?.destinationPort ?? '') === filter.id;
    case 'dns-name': return flow.dns?.name === filter.id;
    case 'dns-error': return filter.id === 'error' && isDnsError(flow);
    case 'drops': return filter.id === 'observed' && flow.drops > 0;
    case 'drop-cause': return flow.loki?.dropCause === filter.id;
    case 'tls-version': return flow.tls?.versions.includes(filter.id) ?? false;
    case 'tls-message': return flow.tls?.packetTypes.includes(filter.id) ?? false;
    case 'interface': return flow.loki?.interfaces.includes(filter.id) ?? false;
  }
}

export function matchesFilters(snapshot: Topology, filters: FilterOption[], flow: TrafficFlow) {
  const source = snapshot.endpoint(flow.source);
  const destination = snapshot.endpoint(flow.destination);
  // Telemetry can outlive a placement for one scrape interval while a pod or
  // node is being replaced. Such a flow is not renderable and must not break
  // filtering or the topology view.
  if (!source || !destination) return false;
  if (filters.some(filter => isFlowFilter(filter) ? !matchesFlowField(snapshot, flow, filter) :
    (filter.side === 'source' && !matchesEndpoint(snapshot, filter, source, flow.sourcePodId, flow.sourceIp)) ||
    (filter.side === 'destination' && !matchesEndpoint(snapshot, filter, destination, flow.destinationPodId, flow.destinationIp)))) return false;

  const inventoryFilters = filters.filter(isInventoryFilter);
  return inventoryFilters.every(filter => matchesEndpoint(snapshot, filter, source, flow.sourcePodId, flow.sourceIp)) ||
    inventoryFilters.every(filter => matchesEndpoint(snapshot, filter, destination, flow.destinationPodId, flow.destinationIp));
}

export function matchesPod(snapshot: Topology, filters: EndpointFilter[], pod: Pod) {
  if (pod.placementId) {
    const peer = snapshot.endpoint(pod.placementId);
    if (!peer) return false;
    return filters.every(filter => matchesEndpoint(snapshot, filter, peer, pod.id, pod.ip));
  }
  return filters.every(filter => {
    if (filter.kind === 'pod') return pod.id === filter.id;
    if (filter.kind === 'ip') return pod.ip === filter.id;
    if (filter.kind === 'namespace') return pod.namespace === filter.id;
    if (filter.kind === 'node') return pod.node === filter.name;
    if (filter.kind === 'region' || filter.kind === 'zone') {
      const node = snapshot.nodes.find(item => item.name === pod.node);
      return filter.kind === 'region' ? node?.region === filter.id : node?.zone === filter.id;
    }
    if (filter.kind === 'owner-kind') return false;
    return false;
  });
}

export function filteredInventory(snapshot: Topology, filters: FilterOption[], flows: TrafficFlow[]) {
  if (!filters.length) return undefined;
  const nodes = new Set<string>();
  const namespaces = new Set<string>();
  const owners = new Set<string>();
  const pods = new Set<string>();
  const addresses = new Set<string>();
  const inventoryFilters = filters.filter(isInventoryFilter);
  const selectedIp = inventoryFilters.find(filter => filter.kind === 'ip')?.id;

  function includeEndpoint(id: string, podId?: string) {
    const peer = snapshot.endpoint(id);
    if (!peer) return;
    if (peer.kind === 'external') {
      addresses.add(peer.ip);
    } else {
      nodes.add(peer.nodeId);
      namespaces.add(peer.namespace);
      owners.add(peer.ownerId);
      if (podId) pods.add(podId);
    }
  }

  if (inventoryFilters.length) {
    for (const pod of snapshot.pods) {
      if (!matchesPod(snapshot, inventoryFilters, pod)) continue;
      if (pod.placementId) includeEndpoint(pod.placementId, pod.id);
      else {
        pods.add(pod.id);
        namespaces.add(pod.namespace);
        const node = snapshot.nodes.find(item => item.name === pod.node);
        if (node) nodes.add(node.id);
      }
    }
  }
  for (const flow of flows) {
    includeEndpoint(flow.source, flow.sourcePodId);
    includeEndpoint(flow.destination, flow.destinationPodId);
  }
  // Keep explicitly selected inventory visible for idle nodes, empty namespaces, and scaled-down owners.
  const namespace = inventoryFilters.find(filter => filter.kind === 'namespace')?.id;
  const ownerId = inventoryFilters.find(filter => filter.kind === 'owner')?.id;
  const ownerKind = inventoryFilters.find(filter => filter.kind === 'owner-kind')?.id;
  const node = inventoryFilters.find(filter => filter.kind === 'node')?.id;
  for (const filter of inventoryFilters) {
    if (filter.kind === 'region') for (const item of snapshot.nodes) if (item.region === filter.id) nodes.add(item.id);
    if (filter.kind === 'zone') for (const item of snapshot.nodes) if (item.zone === filter.id) nodes.add(item.id);
  }
  if (node) nodes.add(node);
  if (namespace) namespaces.add(namespace);
  if (ownerId) {
    owners.add(ownerId);
    const owner = snapshot.ownerById.get(ownerId);
    if (owner) namespaces.add(owner.namespace);
  }
  if (ownerKind) {
    for (const owner of snapshot.owners) {
      if (owner.kind !== ownerKind) continue;
      owners.add(owner.id);
      namespaces.add(owner.namespace);
    }
  }
  if (namespace && !node && !ownerId && !inventoryFilters.some(filter => filterCategory(filter.kind) === 'resource')) {
    for (const owner of snapshot.ownersFor(namespace)) owners.add(owner.id);
  }
  if (selectedIp) addresses.add(selectedIp);
  return { nodes, namespaces, owners, pods, addresses, selectedIp };
}

export type FilteredInventory = NonNullable<ReturnType<typeof filteredInventory>>;
