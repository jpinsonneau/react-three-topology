import { namespacePalette } from './palettes';
import type { ClusterHealth, ClusterNode, ExternalPeer, FlowDirection, FlowSide, Placement, Pod, ResourceEndpoint, TrafficFlow, WorkloadOwner } from './types';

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
