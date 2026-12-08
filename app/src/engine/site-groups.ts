import type { ResourceEndpoint, Topology, WorkloadKind, WorkloadOwner } from '../models/topology';
import type { Site } from './map';
import { categoricalColor, nodePalette } from '../models/palettes';

export type SiteGrouping = 'none' | 'namespace' | 'owner' | 'namespace-owner' | 'node' | 'node-namespace' | 'node-namespace-owner' | 'region' | 'zone' | 'region-zone';
export type PodResource = Extract<ResourceEndpoint, { kind: 'pod' }>;

export type SiteGroup = {
  id: string; name: string; namespace: string; ownerId?: string; kind?: WorkloadKind; color: string; count: number; memberIds: string[];
  x: number; z: number; width: number; depth: number; countUnit: 'pod' | 'workload owner' | 'node'; containsOwners?: boolean;
  category?: 'Node' | 'Namespace' | 'Owner' | 'Pod' | 'Region' | 'Zone'; nodeId?: string;
  scope?: 'node' | 'namespace' | 'node-namespace' | 'region' | 'zone' | 'region-zone';
};

type Marker<T> = { item: T; x: number; z: number };
type GroupLayout<T> = { width: number; depth: number; groups: SiteGroup[]; markers: Marker<T>[] };

export function layoutNodeGroups(snapshot: Topology, sites: Site[], grouping: 'region' | 'zone' | 'region-zone') {
  const nodes = new Map(snapshot.nodes.map(node => [node.id, node]));
  const members = new Map<string, Site[]>();
  for (const site of sites) {
    const node = nodes.get(site.id);
    if (!node) continue;
    const region = node.region ?? 'Unknown region';
    const key = grouping === 'region' ? region : grouping === 'zone' ? node.zone : `${region}:${node.zone}`;
    const list = members.get(key) ?? [];
    list.push(site);
    members.set(key, list);
  }
  const layouts: GroupLayout<Site>[] = [...members.entries()].map(([key, items]) => {
    const node = nodes.get(items[0].id)!;
    const region = node.region ?? 'Unknown region';
    const zone = node.zone || 'Unknown zone';
    const category = grouping === 'region' ? 'Region' as const : grouping === 'zone' ? 'Zone' as const : 'Zone' as const;
    const name = grouping === 'region' ? `Region: ${region}` : grouping === 'zone' ? `Zone: ${zone}` : `Region: ${region} · Zone: ${zone}`;
    const columns = Math.ceil(Math.sqrt(items.length));
    const rows = Math.ceil(items.length / columns);
    const stepX = Math.max(8.1, ...items.map(item => (item.floorWidth ?? 5.7) + 3.9));
    const stepZ = Math.max(12, ...items.map(item => (item.floorDepth ?? 4.1) + 3.9));
    const padding = 1.1;
    const width = columns * stepX - 3.9 + padding * 2;
    const depth = rows * stepZ - 3.9 + padding * 2;
    const markers = items.map((item, index) => {
      const row = Math.floor(index / columns);
      const cells = Math.min(columns, items.length - row * columns);
      const x = (index % columns - (cells - 1) / 2) * stepX;
      const z = (row - (rows - 1) / 2) * stepZ;
      const dx = x - item.x;
      const dz = z - item.z;
      return { item: { ...item,
        x, z,
        floors: item.floors.map(floor => ({ ...floor, rooms: floor.rooms.map(room => ({
          ...room, position: [room.position[0] + dx, room.position[1], room.position[2] + dz] as [number, number, number],
        })) })),
      }, x, z };
    });
    const group: SiteGroup = { id: `node-group:${grouping}:${key}`, name, namespace: '', memberIds: items.map(item => item.id),
      color: grouping === 'region' ? categoricalColor(region, nodePalette) : categoricalColor(zone, nodePalette), count: items.length,
      countUnit: 'node', x: 0, z: 0, width, depth, category, scope: grouping };
    return { width, depth, groups: [group], markers };
  });
  layouts.sort((a, b) => a.groups[0].name.localeCompare(b.groups[0].name));
  const packed = pack(layouts, 3.5, true);
  return { groups: packed.groups, sites: packed.markers.map(marker => {
    const dx = marker.x - marker.item.x;
    const dz = marker.z - marker.item.z;
    return { ...marker.item, x: marker.x, z: marker.z,
      floors: marker.item.floors.map(floor => ({ ...floor, rooms: floor.rooms.map(room => ({
        ...room, position: [room.position[0] + dx, room.position[1], room.position[2] + dz] as [number, number, number],
      })) })),
    };
  }) };
}

function pack<T>(layouts: GroupLayout<T>[], gap: number, preserveOrder = false): GroupLayout<T> {
  if (preserveOrder && layouts.length) {
    const columns = Math.ceil(Math.sqrt(layouts.length));
    const rows = Math.ceil(layouts.length / columns);
    const columnWidths = Array.from({ length: columns }, (_, column) =>
      Math.max(...layouts.filter((_, index) => index % columns === column).map(layout => layout.width)));
    const rowDepths = Array.from({ length: rows }, (_, row) =>
      Math.max(...layouts.slice(row * columns, (row + 1) * columns).map(layout => layout.depth)));
    const xOffsets = columnWidths.map((_, index) => columnWidths.slice(0, index).reduce((sum, width) => sum + width + gap, 0));
    const zOffsets = rowDepths.map((_, index) => rowDepths.slice(0, index).reduce((sum, depth) => sum + depth + gap, 0));
    const width = columnWidths.reduce((sum, value) => sum + value, 0) + gap * (columns - 1);
    const depth = rowDepths.reduce((sum, value) => sum + value, 0) + gap * (rows - 1);
    const groups: SiteGroup[] = [];
    const markers: Marker<T>[] = [];
    layouts.forEach((layout, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const offsetX = xOffsets[column] + (columnWidths[column] - layout.width) / 2;
      const offsetZ = zOffsets[row] + (rowDepths[row] - layout.depth) / 2;
      for (const group of layout.groups) groups.push({ ...group, x: group.x + offsetX, z: group.z + offsetZ });
      for (const marker of layout.markers) markers.push({ ...marker, x: marker.x + offsetX, z: marker.z + offsetZ });
    });
    for (const item of [...groups, ...markers]) { item.x -= width / 2; item.z -= depth / 2; }
    return { width, depth, groups, markers };
  }
  const targetWidth = Math.max(0, ...layouts.map(layout => layout.width),
    Math.sqrt(layouts.reduce((area, layout) => area + (layout.width + gap) * (layout.depth + gap), 0) * 1.5));
  const groups: SiteGroup[] = [];
  const markers: Marker<T>[] = [];
  let x = 0;
  let z = 0;
  let rowDepth = 0;
  let width = 0;
  for (const layout of (preserveOrder ? layouts : [...layouts].sort((a, b) => b.depth - a.depth || b.width - a.width))) {
    if (x && x + layout.width > targetWidth) {
      x = 0;
      z += rowDepth + gap;
      rowDepth = 0;
    }
    const offsetX = x + layout.width / 2;
    const offsetZ = z + layout.depth / 2;
    for (const group of layout.groups) groups.push({ ...group, x: group.x + offsetX, z: group.z + offsetZ });
    for (const marker of layout.markers) markers.push({ ...marker, x: marker.x + offsetX, z: marker.z + offsetZ });
    x += layout.width;
    width = Math.max(width, x);
    rowDepth = Math.max(rowDepth, layout.depth);
    x += gap;
  }
  const depth = z + rowDepth;
  for (const item of [...groups, ...markers]) {
    item.x -= width / 2;
    item.z -= depth / 2;
  }
  return { width, depth, groups, markers };
}

function partition<T>(members: T[], key: (member: T) => string) {
  const result = new Map<string, T[]>();
  for (const member of members) {
    const id = key(member);
    const group = result.get(id);
    if (group) group.push(member);
    else result.set(id, [member]);
  }
  return [...result.values()];
}

function markerGrid<T>(members: T[], stepX: number, stepZ: number, offsetZ: number, capacity = members.length) {
  const columns = Math.ceil(Math.sqrt(Math.max(1, capacity, members.length)));
  const rows = Math.ceil(Math.max(1, capacity, members.length) / columns);
  const markers = members.map((item, index) => {
    const row = Math.floor(index / columns);
    const cells = Math.min(columns, members.length - row * columns);
    return { item, x: (index % columns - (cells - 1) / 2) * stepX, z: (row - (rows - 1) / 2) * stepZ - offsetZ };
  });
  return { width: columns * stepX, depth: rows * stepZ, markers };
}

export function layoutOwnerGroups(snapshot: Topology, owners: WorkloadOwner[], grouping: 'namespace' | 'node' | 'node-namespace', childPageSize = 12) {
  const nodeForOwner = (owner: WorkloadOwner) => {
    const placements = snapshot.placementsFor(owner.id);
    const placement = [...placements].sort((a, b) => b.pods - a.pods || a.nodeId.localeCompare(b.nodeId))[0];
    return placement ? snapshot.nodeById.get(placement.nodeId) : undefined;
  };
  const ownerNode = new Map(owners.map(owner => [owner.id, nodeForOwner(owner)]));
  const layouts = partition(owners, owner => {
    const node = ownerNode.get(owner.id);
    if (grouping === 'node') return node?.id ?? 'unassigned';
    if (grouping === 'node-namespace') return `${node?.id ?? 'unassigned'}:${owner.namespace}`;
    return owner.namespace;
  }).map((members): GroupLayout<WorkloadOwner> => {
    const { namespace } = members[0];
    const node = ownerNode.get(members[0].id);
    const isNodeGroup = grouping !== 'namespace';
    const nodeId = isNodeGroup && node ? node.id : undefined;
    const name = grouping === 'node' ? `Node: ${node?.name ?? 'Unassigned'}` : grouping === 'node-namespace' ? `Node: ${node?.name ?? 'Unassigned'} · Namespace: ${namespace}` : `Namespace: ${namespace}`;
    const childColumns = Math.ceil(Math.sqrt(Math.max(1, childPageSize)));
    const childRows = Math.ceil(childPageSize / childColumns);
    const childSize = Math.max(3.72, childColumns * 0.79 + 1.6, childRows * 0.67 + 1.8);
    const grid = markerGrid(members, Math.max(8.1, childSize + 3.9), Math.max(7.5, childSize + 3.9), 1.5, childPageSize);
    const width = grid.width + 1.2;
    const depth = grid.depth + 4;
    const scope = grouping === 'namespace' ? 'namespace' as const : grouping === 'node' ? 'node' as const : 'node-namespace' as const;
    return { width, depth, markers: grid.markers, groups: [{ id: `${grouping}:${nodeId ?? namespace}`, name, namespace,
      memberIds: members.map(owner => owner.id),
      color: nodeId ? categoricalColor(nodeId, nodePalette) : snapshot.namespaceByName.get(namespace)!.color, count: members.length, countUnit: 'workload owner', x: 0, z: 0, width, depth,
      category: isNodeGroup ? 'Node' : 'Namespace', nodeId, scope }] };
  });
  // Keep node groups together, then namespaces within each node. This makes
  // the packed grid read hierarchically instead of reordering groups by size.
  layouts.sort((a, b) => {
    const left = a.groups[0];
    const right = b.groups[0];
    return (left.nodeId ?? '').localeCompare(right.nodeId ?? '') || left.namespace.localeCompare(right.namespace);
  });
  return pack(layouts, 3.5, true);
}

export function layoutResourceGroups(snapshot: Topology, pods: PodResource[], grouping: Exclude<SiteGrouping, 'none'>) {
  function groupInfo(members: PodResource[], byOwner: boolean, nodeNamespace = false, nodeGrouping = false) {
    const { namespace, ownerId } = members[0].pod;
    const owner = byOwner && ownerId ? snapshot.ownerById.get(ownerId) : undefined;
    const node = snapshot.nodes.find(item => item.name === members[0].pod.node);
    const name = owner ? `Owner: ${owner.name}` : nodeNamespace ? `Node: ${node?.name ?? 'Unassigned'} · Namespace: ${namespace}` : nodeGrouping ? `Node: ${node?.name ?? 'Unassigned'}` : `Namespace: ${namespace}`;
    const category = owner ? 'Owner' as const : nodeNamespace ? 'Namespace' as const : nodeGrouping ? 'Node' as const : 'Namespace' as const;
    const scope = nodeNamespace ? 'node-namespace' as const : nodeGrouping ? 'node' as const : 'namespace' as const;
    const id = owner ? `owner:${node?.id ?? 'unassigned'}:${ownerId}` : nodeNamespace ? `node:${node?.id ?? 'unassigned'}:namespace:${namespace}` : nodeGrouping ? `node:${node?.id ?? 'unassigned'}` : `namespace:${namespace}`;
    return { id, name, namespace, nodeId: node?.id, ownerId: owner?.id, kind: owner?.kind,
      category, scope, color: node ? categoricalColor(node.id, nodePalette) : snapshot.namespaceByName.get(namespace)!.color, count: members.length,
      countUnit: 'pod' as const, x: 0, z: 0 };
  }

  function podGroup(members: PodResource[], byOwner: boolean, nodeNamespace = false, nodeGrouping = false): GroupLayout<PodResource> {
    const grid = markerGrid(members, 3.5, 3.5, byOwner ? 0.5 : 2.25);
    const width = grid.width + 1;
    const depth = grid.depth + (byOwner ? 2 : 5.5);
    return { width, depth, groups: [{ ...groupInfo(members, byOwner, nodeNamespace, nodeGrouping), width, depth, memberIds: members.map(resource => resource.id) }],
      markers: grid.markers };
  }

  const byOwner = grouping === 'owner';
  const nodeNamespace = grouping === 'node-namespace' || grouping === 'node-namespace-owner';
  const nodeGrouping = grouping === 'node' || nodeNamespace;
  const layouts = partition(pods, ({ pod }) => {
    if (grouping === 'owner') return pod.ownerId ?? pod.id;
    if (nodeNamespace) return `${pod.node}:${pod.namespace}`;
    if (grouping === 'node') return pod.node;
    return pod.namespace;
  }).map(members => {
    if (grouping !== 'namespace-owner' && grouping !== 'node-namespace-owner') return podGroup(members, byOwner, nodeNamespace, nodeGrouping);
    const children = pack(partition(members, ({ pod }) => pod.ownerId ?? pod.id).map(ownerPods => podGroup(ownerPods, true, false, false)), 1.1);
    const width = children.width + 3;
    const depth = children.depth + 6.5;
    for (const item of [...children.groups, ...children.markers]) item.z -= 1.75;
    return { width, depth, markers: children.markers,
      groups: [{ ...groupInfo(members, false, nodeNamespace, nodeGrouping), width, depth, containsOwners: true, memberIds: children.groups.map(group => group.id) }, ...children.groups] };
  });
  // Preserve the hierarchy in the packed overview: node, then namespace,
  // then owner groups. The default area-based packing can otherwise scatter
  // related groups across rows.
  layouts.sort((a, b) => {
    const left = a.groups[0];
    const right = b.groups[0];
    return (left.nodeId ?? '').localeCompare(right.nodeId ?? '') || left.namespace.localeCompare(right.namespace) || left.name.localeCompare(right.name);
  });
  return pack(layouts, 2.7, true);
}
