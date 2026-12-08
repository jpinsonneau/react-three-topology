import { compareDns, compareFlows, formatRate } from '../models/topology';
import type { DnsObservation, Layout, LokiFlowDetails, Metric, Pod, ResourceEndpoint, Topology, TrafficFlow, TlsDetails, WorkloadKind } from '../models/topology';
import type { FilteredInventory } from '../core/filters';
import { layoutPods, ownerPodsPerPage, podLayoutOffset } from './pod-layout';
import { categoricalColor, nodePalette, ownerPalette } from '../models/palettes';
import type { EndpointHighlight, EndpointHighlights } from './pod-layout';
import { layoutNodeGroups, layoutOwnerGroups, layoutResourceGroups } from './site-groups';
import type { PodResource, SiteGroup, SiteGrouping } from './site-groups';
import { filterAndSort } from '../core/list-utils';
import type { ListSort } from '../core/list-utils';

export type Position = [number, number, number];
type Point = { id: string; name: string; position: Position; isPod?: true; directCable?: boolean; rearZ?: number; groundRear?: boolean; sideLeft?: number; sideRight?: number; external?: boolean; gatewayZ?: number };
export type Room = Point & { ownerId: string; pods: Pod[]; ownerKind: WorkloadKind | 'Pod' };
type Floor = {
  namespace: string; color: string; y: number; owners: number; hidden: number; rooms: Room[]; width: number; depth: number;
};
export type Site = {
  id: string; name: string; detail: string; x: number; z: number; floors: Floor[];
  hidden: number; pods?: number; external?: { mbps: number; flows: number }; namespace?: string;
  externalLevel?: number;
  nodeColor?: string; floorWidth?: number; floorDepth?: number;
  namespacePage?: { index: number; count: number };
  owner?: { color: string; kind: WorkloadKind; pods: Pod[]; pageSize?: number; preview?: boolean };
  resource?: ResourceEndpoint & { height: number; color: string };
};

export type NamespaceDirection = -1 | 1;
export const namespaceArrowTarget = 'namespace-page-arrow';

export function namespaceDirections(site: Site): NamespaceDirection[] {
  const page = site.namespacePage;
  if (!page) return [];
  const directions: NamespaceDirection[] = [];
  if (page.index > 0) directions.push(-1);
  if (page.index < page.count - 1) directions.push(1);
  return directions;
}

export type Route<T = Point> = {
  id: string; source: T; destination: T; flows: TrafficFlow[];
  direction: ReturnType<Topology['flowDirection']>; mbps: number; drops: number; rttMs: number | null;
  dns?: DnsObservation; tls?: TlsDetails; loki?: LokiFlowDetails;
};
export type FloorPage = { nodeId: string; index: number };
export const floorsPerPage = 9;
export const nodeChildrenPerPage = 9;
export const namespaceChildrenPerPage = 9;
export type ChildMode = 'all' | 'namespaces' | 'owners' | 'resources';

export const compactSiteThreshold = 24;

type Entry = { id: string; ownerId: string; name: string; pods: Pod[] };

function scopedPods(pods: Pod[], inventory?: FilteredInventory) {
  return inventory ? pods.filter(pod => inventory.pods.has(pod.id)) : pods;
}

export function scopedNodeFloors(snapshot: Topology, nodeId: string, inventory?: FilteredInventory) {
  const floors = snapshot.floorsForNode(nodeId);
  if (!inventory) return floors;
  return floors.map(floor => {
    const entries = floor.entries.map(entry => ({ ...entry, pods: scopedPods(snapshot.podsForPlacement(entry.id), inventory).length }))
      .filter(entry => entry.pods > 0);
    return { ...floor, entries, pods: entries.reduce((total, entry) => total + entry.pods, 0) };
  }).filter(floor => floor.pods > 0);
}

function makeFloor(snapshot: Topology, namespace: string, entries: Entry[], x: number, y: number, z: number,
  limit: number, activeOwners: Set<string>, highlights?: EndpointHighlights, childMode: ChildMode = 'owners', floorColor?: string, capacity = limit): Floor {
  const sorted = [...entries];
  const visible = limit > 0 ? sorted.slice(0, limit) : sorted.filter(item => item.pods.some(pod => highlights?.has(pod.id)));
  const gridColumns = Math.ceil(Math.sqrt(Math.max(1, capacity, visible.length)));
  const columns = Math.min(gridColumns, Math.max(1, visible.length));
  const rows = Math.ceil(visible.length / Math.max(1, columns));
  const rooms = visible.map((item, index): Room => ({
    ...item,
    ownerKind: childMode === 'resources' ? 'Pod' : snapshot.ownerById.get(item.ownerId)?.kind ?? 'Pod',
    position: [
      x + (index % columns - (columns - 1) / 2) * 1.9,
      y + 0.3,
      z + (Math.floor(index / columns) - (rows - 1) / 2) * 1.9 - 0.16,
    ],
  }));
  const dimensionCount = Math.max(rooms.length, capacity);
  const dimensionColumns = Math.ceil(Math.sqrt(Math.max(1, dimensionCount)));
  const dimensionRows = Math.ceil(dimensionCount / dimensionColumns);
  const size = Math.max(5.7, dimensionColumns * 1.9 + 1.6, dimensionRows * 1.9 + 1.8);
  return { namespace, color: floorColor ?? snapshot.namespaceByName.get(namespace)?.color ?? '#486581', y, owners: entries.length,
    hidden: limit > 0 ? entries.length - rooms.length : 0, rooms, width: size, depth: size };
}

function makeNodeFloors(snapshot: Topology, groups: ReturnType<Topology['floorsForNode']>, x: number, z: number, total: number,
  namespace: string, activeOwners: Set<string>, highlights?: EndpointHighlights, inventory?: FilteredInventory, childMode: ChildMode = 'owners', pageSize = floorsPerPage, nestedPage = 0, nestedEntriesByNamespace?: Map<string, Entry[]>): Floor[] {
  // Keep the top of a node in place on the final, partial namespace page.
  const offset = total > pageSize ? pageSize - groups.length : 0;
  return [...groups].reverse().map((floor, level) => {
    const entries = floor.entries.flatMap(item => {
      const pods = scopedPods(snapshot.podsForPlacement(item.id), inventory);
      if (childMode !== 'resources') return [{ ...item, name: snapshot.endpoint(item.id).name, pods }];
      return pods.map(pod => ({ id: pod.id, ownerId: pod.id, name: pod.name, pods: [pod] }));
    });
    // Keep namespace floors compact in All mode; the size selector controls
    // namespace paging, while each floor keeps the bounded owner preview.
    // Namespace paging controls the number of floors, not the footprint of
    // each floor. Keep the owner grid bounded so selecting a large namespace
    // page size does not resize every node's building.
    const floorCapacity = childMode === 'all' || childMode === 'namespaces'
      ? nodeChildrenPerPage : pageSize;
    const floorLimit = childMode === 'all' ? floorCapacity : floor.namespace === namespace ? 8 : 0;
    const nestedOffset = childMode === 'all' ? nestedPage * floorCapacity : 0;
    const nestedEntries = childMode === 'all'
      ? (nestedEntriesByNamespace?.get(floor.namespace) ?? entries.slice(nestedOffset, nestedOffset + floorCapacity))
      : entries;
    return makeFloor(snapshot, floor.namespace, nestedEntries, x, 0.78 + (offset + level) * 1.12, z,
      floorLimit, activeOwners, highlights, childMode, undefined, floorCapacity);
  });
}

function nodeChildEntries(snapshot: Topology, groups: ReturnType<Topology['floorsForNode']>, inventory: FilteredInventory | undefined, childMode: ChildMode) {
  return groups.flatMap(floor => floor.entries.flatMap(item => {
    const pods = scopedPods(snapshot.podsForPlacement(item.id), inventory);
    if (childMode === 'owners') return [{ ...item, name: snapshot.endpoint(item.id).name, pods }];
    return pods.map(pod => ({ id: pod.id, ownerId: pod.id, name: pod.name, pods: [pod] }));
  }));
}

function makeNodeChildrenFloor(snapshot: Topology, entries: Entry[], x: number, z: number,
  activeOwners: Set<string>, highlights: EndpointHighlights, childMode: ChildMode, color: string, pageSize: number): Floor[] {
  if (!entries.length) return [];
  return [makeFloor(snapshot, '__node_children__', entries, x, 0.78, z, pageSize, activeOwners, highlights, childMode, color)];
}

function nodeSites(snapshot: Topology, namespace: string, activeOwners: Set<string>, focusedPods: Pod[],
  highlights: EndpointHighlights, floorPage?: FloorPage | null, inventory?: FilteredInventory, childMode: ChildMode = 'owners', namespacePageSize = floorsPerPage, childPageSize = nodeChildrenPerPage, showPreview = true, nestedPage = 0,
  grouping: SiteGrouping = 'none', namespaceQuery = '', namespaceSort: ListSort = 'name', childQuery = '', childSort: ListSort = 'name'): Site[] {
  const focusedNamesByNode = new Map<string, Set<string>>();
  const allowFocusedNamespaceReveal = namespace === 'all' &&
    (!inventory || inventory.namespaces.size >= snapshot.namespaces.length);
  for (const pod of focusedPods) {
    if (!allowFocusedNamespaceReveal) continue;
    const names = focusedNamesByNode.get(pod.node) ?? new Set<string>();
    names.add(pod.namespace);
    focusedNamesByNode.set(pod.node, names);
  }
  const nodes = inventory ? snapshot.nodes.filter(node => inventory.nodes.has(node.id)) : snapshot.nodes;
  const orderedNodes = [...nodes].sort((a, b) => {
    if (grouping === 'region') return (a.region ?? 'Unknown region').localeCompare(b.region ?? 'Unknown region') || a.name.localeCompare(b.name);
    if (grouping === 'zone') return a.zone.localeCompare(b.zone) || a.name.localeCompare(b.name);
    if (grouping === 'region-zone') return `${a.region ?? 'Unknown region'}:${a.zone}`.localeCompare(`${b.region ?? 'Unknown region'}:${b.zone}`) || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name);
  });
  return orderedNodes.map((node, index) => {
    const namespaceFloors = childMode === 'namespaces' || childMode === 'all';
    // Namespace/all views stack floors vertically; their horizontal footprint
    // is the bounded child grid, independent of the namespace page size.
    const gridCapacity = namespaceFloors ? nodeChildrenPerPage : childPageSize;
    const gridColumnsForChildren = Math.ceil(Math.sqrt(Math.max(1, gridCapacity)));
    const gridRowsForChildren = Math.ceil(gridCapacity / gridColumnsForChildren);
    const boxSize = Math.max(5.7, gridColumnsForChildren * 1.9 + 1.6, gridRowsForChildren * 1.9 + 1.8);
    // Namespace/all pages are floor previews: keep node centers at the
    // original default-layout spacing instead of pushing the entire cluster
    // apart when a very large page (256/1024) is selected. Owner/resource
    // children still use their actual footprint for comfortable separation.
    const { x, z } = namespaceFloors
      ? sitePosition(index, nodes.length, 11.2, 12)
      : sitePosition(index, nodes.length, Math.max(8.1, boxSize + 3.9), Math.max(12, boxSize + 3.9));
    const focusedNames = focusedNamesByNode.get(node.name);
    const selectedNode = floorPage?.nodeId === node.id;
    const renderChildren = showPreview || selectedNode;
    const allFloors = filterAndSort(scopedNodeFloors(snapshot, node.id, inventory), namespaceQuery, namespaceSort,
      floor => floor.namespace, floor => `${floor.namespace} ${floor.pods}`, floor => ({ count: floor.pods }));
    const scopedFloors = namespace === 'all' ? allFloors :
      allFloors.filter(floor => floor.namespace === namespace || focusedNames?.has(floor.namespace));
    const pods = scopedFloors.reduce((total, floor) => total + floor.pods, 0);
    const pageCount = Math.ceil(scopedFloors.length / namespacePageSize);
    const page = floorPage?.nodeId === node.id ? Math.min(floorPage.index, Math.max(0, pageCount - 1)) : 0;
    const firstFloor = page * namespacePageSize;
    const pageFloors = scopedFloors.slice(firstFloor, firstFloor + namespacePageSize);
    const pinned = scopedFloors.filter(floor => focusedNames?.has(floor.namespace));
    const groups = [...new Set([...pinned, ...pageFloors])].slice(0, namespacePageSize);
    const childEntries = namespaceFloors ? [] : filterAndSort(nodeChildEntries(snapshot, scopedFloors, inventory, childMode), childQuery, childSort,
      entry => entry.name, entry => `${entry.name} ${snapshot.ownerById.get(entry.ownerId)?.namespace ?? ''} ${snapshot.ownerById.get(entry.ownerId)?.kind ?? ''} ${entry.pods[0]?.node ?? ''}`,
      entry => ({ count: entry.pods.length, kind: snapshot.ownerById.get(entry.ownerId)?.kind, node: entry.pods[0]?.node }));
    const childPageCount = Math.ceil(childEntries.length / childPageSize);
    const childPage = floorPage?.nodeId === node.id ? Math.min(floorPage.index, Math.max(0, childPageCount - 1)) : 0;
    const pageChildren = childEntries.slice(childPage * childPageSize, (childPage + 1) * childPageSize);
    let nestedEntriesByNamespace: Map<string, Entry[]> | undefined;
    if (childMode === 'all') {
      const allEntries = filterAndSort(scopedFloors.flatMap(floor => nodeChildEntries(snapshot, [floor], inventory, 'owners').map(entry => ({ namespace: floor.namespace, entry }))), childQuery, childSort,
        item => item.entry.name, item => `${item.entry.name} ${item.namespace} ${snapshot.ownerById.get(item.entry.ownerId)?.kind ?? ''} ${item.entry.pods[0]?.node ?? ''}`,
        item => ({ count: item.entry.pods.length, kind: snapshot.ownerById.get(item.entry.ownerId)?.kind, node: item.entry.pods[0]?.node }));
      const pageEntries = allEntries.slice(nestedPage * nodeChildrenPerPage, (nestedPage + 1) * nodeChildrenPerPage);
      nestedEntriesByNamespace = new Map<string, Entry[]>();
      for (const item of pageEntries) {
        const entries = nestedEntriesByNamespace.get(item.namespace) ?? [];
        entries.push(item.entry);
        nestedEntriesByNamespace.set(item.namespace, entries);
      }
    }
    const floors = !renderChildren ? [] : namespaceFloors
      ? makeNodeFloors(snapshot, groups, x, z, scopedFloors.length, namespace, activeOwners, highlights, inventory, childMode, namespacePageSize, nestedPage, nestedEntriesByNamespace)
      : makeNodeChildrenFloor(snapshot, pageChildren, x, z, activeOwners, highlights, childMode, nodePalette[index % nodePalette.length], childPageSize);
    const childCount = namespaceFloors ? scopedFloors.length : childEntries.length;
    const childUnit = namespaceFloors ? 'namespace' : childMode === 'resources' ? 'resource' : 'owner';
    return { id: node.id, name: node.name, detail: `${node.region ?? 'Unknown region'} · ${node.zone} · ${childCount} ${childCount === 1 ? childUnit : `${childUnit}s`}`,
      x, z, floors, pods, hidden: namespaceFloors ? scopedFloors.length - floors.length : Math.max(0, childCount - childPageSize),
      nodeColor: nodePalette[index % nodePalette.length], floorWidth: Math.max(5.7, ...floors.map(floor => Math.max(floor.width, floor.depth))), floorDepth: Math.max(5.7, ...floors.map(floor => Math.max(floor.width, floor.depth))),
      namespacePage: namespaceFloors ? (pageCount > 1 ? { index: page, count: pageCount } : undefined) :
        (childPageCount > 1 ? { index: childPage, count: childPageCount } : undefined) };
  });
}

export function revealNamespaceOnNodes(snapshot: Topology, sites: Site[], namespace: string, activeOwners: Set<string>,
  inventory?: FilteredInventory, browsingNode?: string, childMode: ChildMode = 'owners', namespacePageSize = floorsPerPage, childPageSize = nodeChildrenPerPage): Site[] {
  return sites.map(site => {
    if (site.pods === undefined || site.floors.some(floor => floor.namespace === namespace)) return site;
    const hasPinnedFloors = site.floors.some(floor => floor.rooms.length);
    if (hasPinnedFloors && site.id !== browsingNode) return site;

    const allFloors = scopedNodeFloors(snapshot, site.id, inventory);
    const index = allFloors.findIndex(floor => floor.namespace === namespace);
    if (index === -1) return site;

    // A list row can be off the visible page if a focused flow pins a floor. Keep the flow endpoints in place.
    if (hasPinnedFloors) {
      const slot = site.floors.findIndex(floor => !floor.rooms.length);
      if (slot === -1) return site;
      const floor = childMode === 'namespaces'
        ? makeNodeFloors(snapshot, [allFloors[index]], site.x, site.z, allFloors.length, 'all', activeOwners, undefined, inventory, childMode, namespacePageSize)[0]
        : makeNodeChildrenFloor(snapshot, nodeChildEntries(snapshot, allFloors, inventory, childMode), site.x, site.z, activeOwners, new Map(), childMode, site.nodeColor ?? '#486581', childPageSize)[0];
      const floors = [...site.floors];
      floors[slot] = { ...floor, y: floors[slot].y };
      return { ...site, floors };
    }

    const first = Math.floor(index / namespacePageSize) * namespacePageSize;
    const groups = allFloors.slice(first, first + namespacePageSize);
    return {
      ...site,
      floors: childMode === 'namespaces'
        ? makeNodeFloors(snapshot, groups, site.x, site.z, allFloors.length, 'all', activeOwners, undefined, inventory, childMode, namespacePageSize)
        : makeNodeChildrenFloor(snapshot, nodeChildEntries(snapshot, allFloors, inventory, childMode), site.x, site.z, activeOwners, new Map(), childMode, site.nodeColor ?? '#486581', childPageSize),
      hidden: allFloors.length - groups.length,
    };
  });
}

function gridColumns(count: number) {
  return count > 10 ? Math.ceil(Math.sqrt(count * 1.35)) : Math.min(count, 5);
}

function sitePosition(index: number, count: number, stepX = 8.1, stepZ = 12) {
  const columns = gridColumns(count);
  const row = Math.floor(index / columns);
  const rows = Math.ceil(count / columns);
  const cells = count > 10 ? Math.min(columns, count - row * columns) : columns;
  return {
    x: (index % columns - (cells - 1) / 2) * stepX,
    z: (row - (rows - 1) / 2) * stepZ,
  };
}

function namespaceSites(snapshot: Topology, namespace: string, flows: TrafficFlow[], activeOwners: Set<string>,
  highlights: EndpointHighlights, inventory?: FilteredInventory, childPage?: { namespace: string; index: number }, childMode: ChildMode = 'owners', childPageSize = namespaceChildrenPerPage, showPreview = true, nestedPage?: { namespace: string; index: number }, contentQuery = '', contentSort: ListSort = 'name'): Site[] {
  const { endpoint, namespaces, ownersFor, podsForOwner } = snapshot;
  const peers = new Map<string, number>();
  if (namespace !== 'all') {
    for (const flow of flows) {
      for (const peer of [endpoint(flow.source), endpoint(flow.destination)]) {
        if (peer.kind === 'workload' && peer.namespace !== namespace) {
          peers.set(peer.namespace, (peers.get(peer.namespace) ?? 0) + flow.mbps);
        }
      }
    }
  }
  const names = inventory ? [...inventory.namespaces] : namespace === 'all' ?
    [...namespaces].sort((a, b) => b.pods - a.pods).map(item => item.name) :
    [namespace, ...[...peers].sort((a, b) => b[1] - a[1]).map(([name]) => name)];
  return names.map((name, index) => {
    const gridColumnsForChildren = Math.ceil(Math.sqrt(Math.max(1, childPageSize)));
    const gridRowsForChildren = Math.ceil(childPageSize / gridColumnsForChildren);
    const boxSize = Math.max(5.7, gridColumnsForChildren * 1.9 + 1.6, gridRowsForChildren * 1.9 + 1.8);
    const { x, z } = sitePosition(index, names.length, Math.max(8.1, boxSize + 3.9), Math.max(12, boxSize + 3.9));
    const ownerEntries = ownersFor(name).filter(owner => !inventory || inventory.owners.has(owner.id))
      .map(owner => ({ id: owner.id, ownerId: owner.id, name: owner.name, pods: scopedPods(podsForOwner(owner.id), inventory) }));
    const directEntries = snapshot.directPodsForNamespace(name).filter(pod => !inventory || inventory.pods.has(pod.id))
      .map(pod => ({ id: pod.id, ownerId: pod.id, name: pod.name, pods: [pod] }));
    const resourceEntries = snapshot.podsForNamespace(name).filter(pod => !inventory || inventory.pods.has(pod.id))
      .map(pod => ({ id: pod.id, ownerId: pod.id, name: pod.name, pods: [pod] }));
    const activePage = childMode === 'all' ? nestedPage : childPage;
    const allEntries = filterAndSort(childMode === 'resources' ? resourceEntries : [...ownerEntries, ...directEntries], contentQuery, contentSort,
      entry => entry.name, entry => `${entry.name} ${entry.pods[0]?.namespace ?? ''} ${entry.pods[0]?.node ?? ''} ${snapshot.ownerById.get(entry.ownerId)?.kind ?? ''} ${entry.pods[0]?.ip ?? ''}`,
      entry => ({ count: entry.pods.length, kind: snapshot.ownerById.get(entry.ownerId)?.kind, node: entry.pods[0]?.node }));
    const pageCount = Math.ceil(allEntries.length / childPageSize);
    // In All mode the nested page is independent from the regular namespace
    // page state; use it to decide which namespace should render its full
    // selected page instead of only the preview slice.
    const selected = name === namespace || (namespace === 'all' && activePage?.namespace === name);
    const page = selected && activePage?.namespace === name ? Math.min(activePage.index, Math.max(0, pageCount - 1)) : 0;
    // Keep a useful child preview on every namespace, while reserving pagination
    // for the selected namespace. This keeps large namespace views readable.
    const entries = selected || showPreview ? allEntries.slice(selected ? page * childPageSize : 0, (selected ? page + 1 : 1) * childPageSize) : [];
    const childUnit = childMode === 'resources' ? 'resource' : 'child';
    const floor = makeFloor(snapshot, name, entries, x, 0.62, z, childPageSize, activeOwners, highlights, childMode, undefined, childPageSize);
    return { id: name, name, namespace: name, detail: allEntries.length ? `${allEntries.length} ${allEntries.length === 1 ? childUnit : `${childUnit}s`}` : 'Empty namespace',
      floors: [floor], floorWidth: floor.width, floorDepth: floor.depth,
      hidden: allEntries.length - entries.length,
      namespacePage: selected && pageCount > 1 ? { index: page, count: pageCount } : undefined, x, z };
  });
}

function ownerSites(snapshot: Topology, namespace: string, flows: TrafficFlow[], grouping: SiteGrouping, inventory?: FilteredInventory, pageSize = ownerPodsPerPage, showPreview = true, podQuery = '', podSort: ListSort = 'name') {
  const { endpoint, owners, namespaceByName, podsForOwner } = snapshot;
  const rates = new Map<string, number>();
  for (const flow of flows) {
    const source = endpoint(flow.source);
    const destination = endpoint(flow.destination);
    if (source.kind === 'workload') rates.set(source.ownerId, (rates.get(source.ownerId) ?? 0) + flow.mbps);
    if (destination.kind === 'workload' && (source.kind !== 'workload' || source.ownerId !== destination.ownerId)) {
      rates.set(destination.ownerId, (rates.get(destination.ownerId) ?? 0) + flow.mbps);
    }
  }

  const candidates = inventory ? owners.filter(owner => inventory.owners.has(owner.id)) :
    namespace === 'all' ? owners : owners.filter(owner => owner.namespace === namespace || rates.has(owner.id));
  const ranked = [...candidates].sort((a, b) =>
    (rates.get(b.id) ?? 0) - (rates.get(a.id) ?? 0) || a.id.localeCompare(b.id));
  const grouped = grouping === 'namespace' || grouping === 'node' || grouping === 'node-namespace'
    ? layoutOwnerGroups(snapshot, ranked, grouping, pageSize) : undefined;
  const markers = grouped?.markers ?? ranked.map((item, index) => ({ item, ...sitePosition(index, ranked.length) }));
  const sites = markers.map(({ item: owner, x, z }): Site => ({
    x, z, id: owner.id, name: owner.name,
    detail: `${owner.namespace} · ${scopedPods(podsForOwner(owner.id), inventory).length} ${scopedPods(podsForOwner(owner.id), inventory).length === 1 ? 'pod' : 'pods'}`,
    owner: { color: categoricalColor(owner.id, ownerPalette), kind: owner.kind, pods: filterAndSort(scopedPods(podsForOwner(owner.id), inventory), podQuery, podSort,
      pod => pod.name, pod => `${pod.name} ${pod.namespace} ${pod.node} ${pod.ip}`, pod => ({ node: pod.node })), pageSize, preview: showPreview },
    floors: [], hidden: 0,
  }));
  return { sites, groups: grouped?.groups ?? [], width: grouped?.width ?? 0, depth: grouped?.depth ?? 0 };
}

function aggregateRoutes<T extends { id: string }>(snapshot: Topology, flows: TrafficFlow[],
  getEndpoint: (flow: TrafficFlow, side: 'source' | 'destination') => T) {
  const mergeTls = (a: TlsDetails | undefined, b: TlsDetails | undefined): TlsDetails | undefined => {
    if (!a) return b;
    if (!b) return a;
    const unique = (values: string[]) => [...new Set(values)];
    return { versions: unique([...a.versions, ...b.versions]), flags: unique([...a.flags, ...b.flags]),
      groups: unique([...a.groups, ...b.groups]), packetTypes: unique([...a.packetTypes, ...b.packetTypes]) };
  };
  const mergeLoki = (a: LokiFlowDetails | undefined, b: LokiFlowDetails | undefined): LokiFlowDetails | undefined => {
    if (!a) return b;
    if (!b) return a;
    const unique = (values: string[]) => [...new Set(values)];
    return { protocol: b.protocol ?? a.protocol, sourcePort: b.sourcePort ?? a.sourcePort, destinationPort: b.destinationPort ?? a.destinationPort,
      bytes: b.bytes ?? a.bytes, packets: b.packets ?? a.packets, interfaces: unique([...a.interfaces, ...b.interfaces]),
      networkNames: unique([...a.networkNames, ...b.networkNames]), flags: unique([...a.flags, ...b.flags]),
      dropCause: b.dropCause ?? a.dropCause, dropState: b.dropState ?? a.dropState, dscp: b.dscp ?? a.dscp, rttMs: b.rttMs ?? a.rttMs };
  };
  const routes = new Map<string, Route<T>>();
  for (const flow of flows) {
    const source = getEndpoint(flow, 'source');
    const destination = getEndpoint(flow, 'destination');
    const id = `${source.id} > ${destination.id}`;
    let route = routes.get(id);
    if (!route) {
      route = { id, source, destination, flows: [], direction: snapshot.flowDirection(flow), mbps: 0, drops: 0, rttMs: null };
      routes.set(id, route);
    }
    route.flows.push(flow);
    route.mbps += flow.mbps;
    route.drops += flow.drops;
    if (flow.rttMs !== null) route.rttMs = Math.max(route.rttMs ?? 0, flow.rttMs);
    if (flow.dns && compareDns(flow.dns, route.dns) < 0) route.dns = flow.dns;
    route.tls = mergeTls(route.tls, flow.tls);
    route.loki = mergeLoki(route.loki, flow.loki);
  }
  return [...routes.values()];
}

function focusedRouteFor(snapshot: Topology, flow: TrafficFlow, source: Point, destination: Point): Route {
  return { ...flow, id: `focused:${flow.id}`, flows: [flow], direction: snapshot.flowDirection(flow), source, destination };
}

function siteDepth(sites: Site[], padding: number, groups: SiteGroup[] = []) {
  // `padding` is the fallback footprint for marker-only sites. Detailed
  // floors can be much larger than that (for example a 32x32 page at size
  // 1024), so include the actual footprint when calculating the scene bounds.
  // Otherwise the camera framing clips the front/back rows of the grid.
  const edges = [...sites.flatMap(site => {
    const footprint = Math.max(padding, site.floorDepth ?? 0, site.resource ? 1.4 : 0);
    return [site.z - footprint / 2, site.z + footprint / 2];
  }),
    ...groups.flatMap(group => [group.z - group.depth / 2, group.z + group.depth / 2])];
  const centerZ = sites.length > compactSiteThreshold || groups.length ? (Math.min(...edges) + Math.max(...edges)) / 2 : 0;
  const depth = Math.max(10, ...edges.map(z => Math.abs(z - centerZ) * 2));
  return { depth, centerZ };
}

function siteWidth(site: Site, fallback: number) {
  return Math.max(fallback, site.floorWidth ?? 0, site.resource ? 1.4 : 0);
}

function resourceMap(snapshot: Topology, namespace: string, flows: TrafficFlow[], highlights: EndpointHighlights,
  showIdlePeers: boolean, selectedPod: Pod | undefined, focusedFlow: TrafficFlow | undefined, inventory: FilteredInventory | undefined,
  grouping: SiteGrouping) {
  const { flowResource } = snapshot;
  const groups = aggregateRoutes(snapshot, flows, flowResource);
  const visible = groups;
  const resources = new Map<string, ResourceEndpoint>();
  for (const pod of scopedPods(snapshot.pods, inventory)) {
    if (inventory || namespace === 'all' || pod.namespace === namespace) {
      resources.set(pod.id, { id: pod.id, name: pod.name, kind: 'pod', pod });
    }
  }
  for (const peer of snapshot.externals) {
    if (showIdlePeers || inventory?.addresses.has(peer.ip)) {
      const id = `ip:${peer.ip}`;
      resources.set(id, { id, name: peer.ip, kind: 'ip', external: peer });
    }
  }
  for (const { source, destination } of groups) {
    resources.set(source.id, source);
    resources.set(destination.id, destination);
  }
  const source = focusedFlow && flowResource(focusedFlow, 'source');
  const destination = focusedFlow && flowResource(focusedFlow, 'destination');
  if (source && destination) {
    resources.set(source.id, source);
    resources.set(destination.id, destination);
  }
  if (selectedPod) resources.set(selectedPod.id, { id: selectedPod.id, name: selectedPod.name, kind: 'pod', pod: selectedPod });
  const selectedIp = inventory?.selectedIp;
  if (selectedIp && !resources.has(`ip:${selectedIp}`)) {
    resources.set(`ip:${selectedIp}`, { id: `ip:${selectedIp}`, name: selectedIp, kind: 'ip',
      external: snapshot.externals.find(peer => peer.ip === selectedIp) });
  }

  const rates = new Map<string, number>();
  for (const route of groups) {
    for (const id of new Set([route.source.id, route.destination.id])) rates.set(id, (rates.get(id) ?? 0) + route.mbps);
  }
  const outside = [...resources.values()].filter(resource => resource.kind === 'ip' && resource.external);
  const inside = [...resources.values()].filter(resource => resource.kind === 'pod' || !resource.external);
  const namespaceOf = (resource: ResourceEndpoint) => resource.kind === 'pod' ? resource.pod.namespace : '';
  inside.sort((a, b) => namespaceOf(a).localeCompare(namespaceOf(b)) || a.name.localeCompare(b.name));
  outside.sort((a, b) => (rates.get(b.id) ?? 0) - (rates.get(a.id) ?? 0));

  const sites: Site[] = [];
  const points = new Map<string, Point>();
  const rowDepth = 5.7;

  function addSite(resource: ResourceEndpoint, x: number, z: number) {
    const rate = rates.get(resource.id) ?? 0;
    const height = resource.kind === 'pod' ? 0.84 : 2 * Math.max(0.56, externalMarkerSize(rate));
    const detail = resource.kind === 'pod' ? `${resource.pod.namespace} · ${resource.pod.node}` :
      [resource.external?.name, formatRate(rate)].filter(Boolean).join(' · ');
    const color = resource.kind === 'pod' ? snapshot.namespaceByName.get(resource.pod.namespace)!.color : '#f5c481';
    sites.push({ id: resource.id, name: resource.name, x, z, detail, floors: [], hidden: 0,
      externalLevel: resource.kind === 'ip' && resource.external ? 4.5 : undefined, resource: { ...resource, height, color } });
    points.set(resource.id, { id: resource.id, name: resource.name, position: [x, (resource.kind === 'ip' && resource.external ? 4.5 : 0) + height / 2, z],
      isPod: resource.kind === 'pod' ? true : undefined, external: resource.kind === 'ip' && Boolean(resource.external),
      gatewayZ: resource.kind === 'ip' && resource.external ? (boundaryZ ?? -3) - 1.8 : undefined });
  }

  function addSites(items: ResourceEndpoint[], startZ: number, stepZ: number) {
    const columns = gridColumns(items.length);
    items.forEach((resource, index) => {
      const row = Math.floor(index / columns);
      const cells = Math.min(columns, items.length - row * columns);
      const x = (index % columns - (cells - 1) / 2) * 6.2;
      const z = startZ + row * stepZ;
      addSite(resource, x, z);
    });
  }

  const podLayout = grouping === 'none' ? undefined :
    layoutResourceGroups(snapshot, inside.filter((resource): resource is PodResource => resource.kind === 'pod'), grouping);
  const siteGroups = podLayout?.groups ?? [];
  let firstZ = inside.length ? -(Math.ceil(inside.length / gridColumns(inside.length)) - 1) * rowDepth / 2 : 0;
  if (podLayout?.groups.length) {
    for (const { item, x, z } of podLayout.markers) addSite(item, x, z);
    firstZ = -podLayout.depth / 2;
    addSites(inside.filter(resource => resource.kind === 'ip'), podLayout.depth / 2 + rowDepth, rowDepth);
  } else {
    addSites(inside, firstZ, rowDepth);
  }
  const boundaryZ = outside.length ? firstZ - 3.2 : null;
  if (boundaryZ !== null) addSites(outside, boundaryZ - 7.8, -rowDepth);

  const routes = visible.filter(route => route.flows.length !== 1 || route.flows[0] !== focusedFlow)
    .map(route => ({ ...route, source: points.get(route.source.id)!, destination: points.get(route.destination.id)! }));
  const focusedRoute = focusedFlow && source && destination && focusedRouteFor(snapshot, focusedFlow, points.get(source.id)!, points.get(destination.id)!);
  const width = Math.max(13, (podLayout?.width ?? 0) + 2,
    ...sites.map(site => Math.abs(site.x) * 2 + siteWidth(site, 6.2)));
  return { sites, routes, totalRoutes: groups.length, focusedRoute, highlights, width, ...siteDepth(sites, rowDepth, siteGroups),
    boundaryZ, siteGroups };
}

export type BuildMapOptions = {
  showIdlePeers?: boolean; floorPage?: FloorPage | null; selectedPod?: Pod; focusedFlow?: TrafficFlow; metric?: Metric;
  inventory?: FilteredInventory; grouping?: SiteGrouping; namespaceChildPage?: { namespace: string; index: number }; childMode?: ChildMode;
  namespacePageSize?: number; childPageSize?: number; namespaceChildPageSize?: number; ownerPageSize?: number; showPreview?: boolean;
  namespaceNestedPage?: { namespace: string; index: number }; nodeNestedPage?: number;
  nodeNamespaceQuery?: string; nodeNamespaceSort?: ListSort; nodeChildQuery?: string; nodeChildSort?: ListSort;
  namespaceContentQuery?: string; namespaceContentSort?: ListSort; ownerPodQuery?: string; ownerPodSort?: ListSort;
};

export function buildMap(snapshot: Topology, layout: Layout, namespace: string, flows: TrafficFlow[], activeOwners: Set<string>, options: BuildMapOptions = {}) {
  const { showIdlePeers = false, floorPage, selectedPod, focusedFlow, metric = 'traffic', inventory, grouping = 'none', namespaceChildPage,
    childMode, namespacePageSize = floorsPerPage, childPageSize = nodeChildrenPerPage, namespaceChildPageSize = namespaceChildrenPerPage,
    ownerPageSize = ownerPodsPerPage, showPreview = true, namespaceNestedPage, nodeNestedPage = 0,
    nodeNamespaceQuery = '', nodeNamespaceSort = 'name', nodeChildQuery = '', nodeChildSort = 'name',
    namespaceContentQuery = '', namespaceContentSort = 'name', ownerPodQuery = '', ownerPodSort = 'name' } = options;
  const { endpoint, externals, flowResource, podById } = snapshot;
  const highlights = new Map<string, EndpointHighlight>();
  if (selectedPod) highlights.set(selectedPod.id, 'selected');
  const focusedPods: Pod[] = [];
  if (focusedFlow) {
    for (const role of ['source', 'destination'] as const) {
      const podId = focusedFlow[`${role}PodId`];
      const pod = podId ? podById.get(podId) : undefined;
      if (pod) focusedPods.push(pod);
      const peerId = focusedFlow[role];
      const peer = endpoint(peerId);
      const id = layout === 'resources' ? flowResource(focusedFlow, role).id :
        pod?.id ?? (peer?.kind === 'external' ? peerId : undefined);
      if (id) highlights.set(id, highlights.get(id) === 'source' ? 'both' : role);
    }
  }
  if (layout === 'resources') return resourceMap(snapshot, namespace, flows, highlights, showIdlePeers,
    selectedPod, focusedFlow, inventory, grouping);
  const ownerLayout = layout === 'owners' ? ownerSites(snapshot, namespace, flows, grouping, inventory, ownerPageSize, showPreview, ownerPodQuery, ownerPodSort) : undefined;
  const baseSites = ownerLayout?.sites ?? (layout === 'nodes' ? nodeSites(snapshot, namespace, activeOwners,
    selectedPod ? [...focusedPods, selectedPod] : focusedPods, highlights, floorPage, inventory, childMode ?? 'owners', namespacePageSize, childPageSize, showPreview, nodeNestedPage, grouping,
    nodeNamespaceQuery, nodeNamespaceSort, nodeChildQuery, nodeChildSort) :
    namespaceSites(snapshot, namespace, flows, activeOwners, highlights, inventory, namespaceChildPage, childMode ?? 'owners', namespaceChildPageSize, showPreview, namespaceNestedPage, namespaceContentQuery, namespaceContentSort));
  const nodeGroupLayout = layout === 'nodes' && (grouping === 'region' || grouping === 'zone' || grouping === 'region-zone')
    ? layoutNodeGroups(snapshot, baseSites, grouping) : undefined;
  const sites = nodeGroupLayout?.sites ?? baseSites;
  const siteGroups = ownerLayout?.groups ?? nodeGroupLayout?.groups ?? [];
  const externalTraffic = new Map(externals.map(peer => [peer.id, { mbps: 0, flows: 0 }]));
  for (const flow of flows) {
    const peer = externalTraffic.get(flow.source) ?? externalTraffic.get(flow.destination);
    if (!peer) continue;
    peer.mbps += flow.mbps;
    peer.flows += 1;
  }
  const outside = externals.filter(item => showIdlePeers || externalTraffic.get(item.id)!.flows > 0 || inventory?.addresses.has(item.ip))
    .sort((a, b) => externalTraffic.get(b.id)!.mbps - externalTraffic.get(a.id)!.mbps);
  const boundaryZ = Math.min(-(ownerLayout?.depth ?? 0) / 2, ...sites.map(site => site.z)) - 5.5;
  const externalLevel = Math.max(4.5, ...sites.map(site => site.floors.at(-1)?.y ?? 0)) + 1.5;
  const peersPerRow = gridColumns(outside.length);
  const groupedNodeView = layout === 'nodes' && (grouping === 'region' || grouping === 'zone' || grouping === 'region-zone');
  const groupedLeft = groupedNodeView && siteGroups.length ? Math.min(...siteGroups.map(group => group.x - group.width / 2)) : 0;
  const groupedRight = groupedNodeView && siteGroups.length ? Math.max(...siteGroups.map(group => group.x + group.width / 2)) : 0;
  const groupedWidth = groupedRight - groupedLeft;
  const externalSites = outside.map(({ id, name }, index): Site => {
    const row = Math.floor(index / peersPerRow);
    const columns = Math.min(peersPerRow, outside.length - row * peersPerRow);
    const columnSpacing = groupedNodeView && columns > 1 ? Math.max(8.1, groupedWidth / (columns - 1)) : 8.1;
    const external = externalTraffic.get(id)!;
    const { mbps, flows: count } = external;
    const traffic = count ? `${formatRate(mbps)} · ${count} ${count === 1 ? 'flow' : 'flows'}` : 'No observed flows';
    return {
      id, name, detail: traffic,
      x: (index % peersPerRow - (columns - 1) / 2) * columnSpacing,
      z: boundaryZ - 9 - row * 6.7, floors: [], hidden: 0, external, externalLevel,
    };
  });
  sites.push(...externalSites);
  if (layout === 'nodes' && (grouping === 'region' || grouping === 'zone' || grouping === 'region-zone')) {
    const edges = sites.flatMap(site => [site.x - (site.floorWidth ?? 5.7) / 2, site.x + (site.floorWidth ?? 5.7) / 2]);
    const groupEdges = siteGroups.flatMap(group => [group.x - group.width / 2, group.x + group.width / 2]);
    const centerX = (Math.min(...edges, ...groupEdges) + Math.max(...edges, ...groupEdges)) / 2;
    if (Number.isFinite(centerX) && Math.abs(centerX) > 0.01) {
      for (const site of sites) {
        site.x -= centerX;
        site.floors = site.floors.map(floor => ({ ...floor, rooms: floor.rooms.map(room => ({
          ...room, position: [room.position[0] - centerX, room.position[1], room.position[2]] as Position,
        })) }));
      }
      for (const group of siteGroups) group.x -= centerX;
    }
  }
  const points = new Map<string, Point>();

  function addPodPoints(pods: Pod[], [x, y, z]: Position, compact: boolean, includeDisplayed = false, rearZ?: number, sideLeft?: number, sideRight?: number, maxVisible = compact ? 6 : ownerPodsPerPage) {
    // A highlighted pod is not necessarily rendered in the current scope
    // (for example owner pods are hidden in Nodes/Owners-only views). Do not
    // create a cable endpoint for invisible geometry; anchor() will then use
    // the visible owner/namespace/node fallback.
    if (!includeDisplayed) return;
    const { entries } = layoutPods(pods, compact, highlights, maxVisible);
    for (const entry of entries) {
      points.set(entry.pod.id, { id: entry.pod.id, name: entry.pod.name, isPod: true, directCable: true, rearZ, sideLeft, sideRight,
        position: [x + entry.x, y + podLayoutOffset(compact) + entry.y, z + entry.z] });
    }
  }

  for (const site of sites) {
    const unfilteredInventory = !inventory || inventory.namespaces.size >= snapshot.namespaces.length;
    const namespaceFloor = site.floors.at(-1);
    const namespaceAnchor = layout === 'namespaces' && namespaceFloor
      ? [site.x, namespaceFloor.y + 0.1, site.z] as Position : undefined;
    points.set(site.id, { ...site, directCable: (layout === 'owners' && Boolean(site.owner)) || Boolean(namespaceAnchor),
      rearZ: unfilteredInventory && (layout === 'nodes' || layout === 'namespaces')
        ? site.z - (site.floorDepth ?? 5.7) / 2 - 1.4 : undefined,
      groundRear: layout === 'nodes' && !site.namespace && !site.owner,
      external: Boolean(site.external || (site.resource?.kind === 'ip' && site.resource.external)),
      gatewayZ: site.external || (site.resource?.kind === 'ip' && site.resource.external) ? boundaryZ - 1.8 : undefined,
      position: namespaceAnchor ?? [site.x, site.external ? site.externalLevel! :
      (site.floors.at(-1)?.y ?? 0) + 0.7, site.z] });
    const ownerPodsDisplayed = layout === 'owners' && (showPreview || activeOwners.has(site.id));
    if (site.owner) addPodPoints(site.owner.pods, [site.x, 0, site.z], false, ownerPodsDisplayed, undefined, undefined, site.owner.pageSize ?? ownerPodsPerPage);
    for (const floor of site.floors) {
      const floorRearZ = layout === 'nodes' && namespace === 'all' && unfilteredInventory && (childMode === 'namespaces' || childMode === 'all')
        ? site.z - floor.depth / 2 - 1.4 : undefined;
      const visibleNodeFloor = layout === 'nodes' && (childMode === 'namespaces' || childMode === 'all');
      points.set(`${site.id}/${floor.namespace}`, {
        id: `${site.id}/${floor.namespace}`, name: `${site.name} / ${floor.namespace}`,
        directCable: floorRearZ !== undefined || visibleNodeFloor,
        rearZ: floorRearZ,
        sideLeft: layout === 'nodes' ? site.x - floor.width / 2 - 1.2 : undefined,
        sideRight: layout === 'nodes' ? site.x + floor.width / 2 + 1.2 : undefined,
        position: floorRearZ !== undefined ? [site.x, floor.y + 0.1, floorRearZ] : visibleNodeFloor ? [site.x, floor.y + 0.1, site.z] : [site.x + 2.48, floor.y + 0.52, site.z - 1.3],
      });
      for (const room of floor.rooms) {
        const rearZ = layout === 'nodes' && namespace === 'all' && unfilteredInventory && (childMode === 'namespaces' || childMode === 'all')
          ? site.z - floor.depth / 2 - 1.4 : undefined;
        const sideLeft = layout === 'nodes' ? site.x - floor.width / 2 - 1.2 : undefined;
        const sideRight = layout === 'nodes' ? site.x + floor.width / 2 + 1.2 : undefined;
        points.set(room.id, { ...room, directCable: true, rearZ, sideLeft, sideRight,
          position: room.ownerKind === 'Pod' ? room.position : [room.position[0], room.position[1] + podLayoutOffset(true), room.position[2]] as Position });
        const roomPodsDisplayed =
          (layout === 'nodes' && (childMode === 'namespaces' || childMode === 'all' || childMode === 'resources')) ||
          (layout === 'namespaces' && (childMode === 'all' || childMode === 'resources'));
        if (room.ownerKind === 'Pod' && room.pods[0]) {
          // Direct pods use DirectPodMesh at the room-cell center; do not use
          // the compact owner grid offsets for their cable endpoint.
          points.set(room.pods[0].id, { id: room.pods[0].id, name: room.pods[0].name, isPod: true, directCable: true, rearZ, sideLeft, sideRight,
            position: [room.position[0], room.position[1] - 0.035, room.position[2]] });
        } else {
          addPodPoints(room.pods, room.position, true, roomPodsDisplayed, rearZ, sideLeft, sideRight);
        }
      }
    }
  }

  function anchor(id: string, podId?: string): Point | undefined {
    // Prefer the concrete pod whenever it is part of the currently rendered
    // map. If that pod is not displayed (page, scope, or LOD), points.get is
    // absent and the normal owner/namespace/node fallback below is used.
    if (podId) {
      const pod = points.get(podId);
      if (pod) return pod;
    }
    const peer = endpoint(id);
    if (!peer) return points.get(id);
    if (peer.kind === 'external') return points.get(id);
    if (layout === 'owners') return points.get(peer.ownerId);
    const nodePoint = points.get(peer.nodeId);
    const namespacePoint = layout === 'nodes'
      ? points.get(`${peer.nodeId}/${peer.namespace}`)
      : points.get(peer.namespace);
    const ownerPoint = points.get(layout === 'nodes' ? id : peer.ownerId);
    // `all` is not a real namespace and must not force every route to its
    // parent. Prefer the deepest rendered hierarchy, then fall back upward.
    if (namespace === 'all' || peer.namespace === namespace) {
      if (ownerPoint) return ownerPoint;
      if (namespacePoint) return namespacePoint;
    }
    return namespacePoint ?? nodePoint ?? ownerPoint ?? points.get(peer.namespace) ?? points.get(peer.nodeId);
  }

  // A live inventory refresh can briefly leave a flow pointing at a resource
  // whose node/namespace site has already disappeared from the current map.
  // Do not let that transient state dereference an undefined point and blank
  // the entire topology; simply omit that route until the next refresh.
  const routableFlows = flows.filter(flow => Boolean(anchor(flow.source, flow.sourcePodId) &&
    anchor(flow.destination, flow.destinationPodId)));
  const routes = aggregateRoutes(snapshot, routableFlows, (flow, side) => anchor(flow[side], flow[`${side}PodId`])!);
  const width = Math.max(13, (ownerLayout?.width ?? 0) + 2,
    ...sites.map(site => Math.abs(site.x) * 2 + siteWidth(site, 9)));
  const focusedSource = focusedFlow && anchor(focusedFlow.source, focusedFlow.sourcePodId);
  const focusedDestination = focusedFlow && anchor(focusedFlow.destination, focusedFlow.destinationPodId);
  const focusedRoute = focusedFlow && focusedSource && focusedDestination
    ? focusedRouteFor(snapshot, focusedFlow, focusedSource, focusedDestination) : undefined;
  return { sites, routes, totalRoutes: routes.length, focusedRoute, highlights, width, ...siteDepth(sites, 7, siteGroups),
    boundaryZ: outside.length ? boundaryZ : null, siteGroups };
}

export function externalMarkerSize(mbps: number) {
  return 0.26 + Math.log10(1 + mbps) * 0.34;
}

