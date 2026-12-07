import { createInventory } from './topology';
import type { DnsObservation, ExternalPeer, Placement, Pod, Topology, TrafficFlow, WorkloadKind, WorkloadOwner } from './topology';

function makeFlow(index: number, source: Pod | ExternalPeer, destination: Pod | ExternalPeer,
  mbps: number, drops: number, rttMs: number | null, cause?: string, dns?: DnsObservation): TrafficFlow {
  return {
    id: `f${index + 1}`, mbps, drops, rttMs, cause, dns,
    tls: index % 3 === 0 ? {
      versions: [index % 5 === 0 ? 'TLS1.2' : 'TLS1.3'],
      flags: [index % 4 === 0 ? 'Handshake' : 'ACK'],
      groups: [index % 2 === 0 ? 'X25519' : 'P-256'],
      packetTypes: [index % 4 === 0 ? 'ClientHello' : 'AppData'],
    } : undefined,
    source: 'placementId' in source && source.placementId ? source.placementId : source.id,
    destination: 'placementId' in destination && destination.placementId ? destination.placementId : destination.id,
    sourcePodId: 'placementId' in source && source.placementId ? source.id : undefined,
    destinationPodId: 'placementId' in destination && destination.placementId ? destination.id : undefined,
    sourceIp: source.ip, destinationIp: destination.ip,
    rttSamples: rttMs === null ? 0 : Math.max(3, Math.round(mbps * 6)),
  };
}

function mockDns(index: number, namespace?: string): DnsObservation {
  const responseCode = index % 37 === 0 ? 'SERVFAIL' : index % 19 === 0 ? 'REFUSED' : index % 9 === 0 ? 'NXDOMAIN' : 'NOERROR';
  const latencyMs = index % 13 === 5 ? null : responseCode === 'SERVFAIL' ? 180 + index % 90 :
    index % 11 === 0 ? 65 + index % 40 : 2 + index % 17;
  const host = responseCode === 'NXDOMAIN' ? 'missing' : 'api';
  return { responseCode, latencyMs, name: namespace ? `${host}.${namespace}.svc.cluster.local` : `${host}.example.test` };
}

const nodes = Array.from({ length: 10 }, (_, index) => ({
  id: `node-${index + 1}`,
  name: `worker-${String(index + 1).padStart(2, '0')}`,
  zone: ['zone-a', 'zone-b', 'zone-c'][Math.floor(index / 3.5)],
  region: index < 6 ? 'region-east' : 'region-west',
}));

const externals: ExternalPeer[] = [
  { id: 'external-internet', name: 'Public internet', category: 'Public clients', ip: '203.0.113.14' },
  { id: 'external-corp', name: 'Corporate WAN', category: 'Private network', ip: '198.51.100.28' },
  { id: 'external-partner', name: 'Payment partner', category: 'Partner network', ip: '203.0.113.80' },
  { id: 'external-storage', name: 'Object storage', category: 'Cloud service', ip: '192.0.2.50' },
  { id: 'external-saas', name: 'Telemetry SaaS', category: 'SaaS provider', ip: '198.51.100.63' },
  { id: 'external-registry', name: 'Build registry', category: 'Artifact service', ip: '192.0.2.116' },
  { id: 'external-webhook', name: 'Shipping webhook', category: 'Vendor endpoint', ip: '203.0.113.91' },
  { id: 'external-recovery', name: 'Recovery VPN', category: 'Standby network', ip: '198.51.100.98' },
];

const busyNamespaces = [
  ['storefront', 54], ['payments', 43], ['data-platform', 39], ['observability', 32],
  ['fulfillment', 26], ['identity', 20], ['ingress-system', 14], ['search', 12],
  ['kube-system', 10], ['cert-manager', 4],
] as const;
const teams = ['catalog', 'checkout', 'customer', 'fraud', 'inventory', 'logistics', 'marketing', 'orders', 'pricing', 'support', 'warehouse', 'analytics'];
const profiles: { name: string; count: number }[] = [
  ...busyNamespaces.map(([name, count]) => ({ name, count })),
  ...teams.flatMap((team, index) => ['prod', 'staging', 'dev'].map((env, tier) => ({
    name: `${team}-${env}`,
    count: 3 + (index * 3 + tier * 5) % 13 + (3 - tier) * 2,
  }))),
  ...Array.from({ length: 36 }, (_, index) => ({ name: `preview-${401 + index}`, count: 1 + index % 2 })),
  ...Array.from({ length: 38 }, (_, index) => ({ name: `sandbox-${String(index + 1).padStart(2, '0')}`, count: 0 })),
];

const namedOwners: Record<string, string[]> = {
  storefront: ['web-gateway', 'catalog-api', 'cart-api', 'checkout-api', 'image-cache', 'session-cache'],
  payments: ['payments-api', 'ledger-db', 'settlement', 'fraud-scorer', 'token-vault'],
  'data-platform': ['event-stream', 'data-warehouse', 'backup-writer', 'stream-processor'],
  observability: ['otel-collector', 'metrics-store', 'log-indexer', 'alert-router'],
  'ingress-system': ['public-router', 'private-router', 'edge-gateway'],
  'kube-system': ['cluster-dns', 'network-agent', 'metrics-server'],
};
const components = ['api', 'worker', 'cache', 'consumer', 'scheduler', 'webhook', 'indexer', 'sync', 'controller', 'exporter'];
const kinds: WorkloadKind[] = ['Deployment', 'Deployment', 'StatefulSet', 'Deployment', 'CronJob', 'Deployment'];
const namedKinds = new Map<string, WorkloadKind>([
  ['observability/otel-collector', 'DaemonSet'],
  ['search/search-api-01', 'ReplicaSet'],
]);

const generalPool = [26, 20, 16, 13, 10, 7, 5, 3].map((weight, index) => ({ node: nodes[index], weight }));
const previewPool = new Map([
  ['preview-435', nodes[8]],
  ['preview-434', nodes[9]],
  ['preview-436', nodes[9]],
]);

function placementNodes(namespace: string, namespaceIndex: number, ownerIndex: number, count: number) {
  const reservedNode = previewPool.get(namespace);
  if (reservedNode) return [reservedNode];

  const available = [...generalPool];
  let seed = (Math.imul(namespaceIndex + 1, 73856093) ^ Math.imul(ownerIndex + 1, 19349663)) >>> 0;
  return Array.from({ length: count }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const totalWeight = available.reduce((sum, candidate) => sum + candidate.weight, 0);
    let ticket = seed / 2 ** 32 * totalWeight;
    // Draw without replacement so an owner keeps distinct node placements.
    const pick = available.findIndex(candidate => {
      ticket -= candidate.weight;
      return ticket < 0;
    });
    return available.splice(pick, 1)[0].node;
  });
}

const owners: WorkloadOwner[] = [];
const placements: Placement[] = [];

for (const [namespaceIndex, { name: namespace, count }] of profiles.entries()) {
  for (let index = 0; index < count; index += 1) {
    const name = namedOwners[namespace]?.[index] ??
      `${namespace.split('-')[0]}-${components[index % components.length]}-${String(index + 1).padStart(2, '0')}`;
    const id = `${namespace}/${name}`;
    const owner: WorkloadOwner = {
      id, namespace, name,
      kind: namedKinds.get(id) ?? (name.endsWith('-db') ? 'StatefulSet' : index < 4 ? 'Deployment' : kinds[index % kinds.length]),
    };
    owners.push(owner);
    const replicas = namespaceIndex < 8
      ? (index === 0 ? 5 : 1 + (index * 5 + namespaceIndex) % 3)
      : (count > 2 && index % 7 === 0 ? 2 : 1);
    for (const [replica, node] of placementNodes(namespace, namespaceIndex, index, replicas).entries()) {
      const pods = owner.kind === 'DaemonSet' ? 1 :
        namespaceIndex < 8 ? 1 + (index * 3 + replica * 2 + namespaceIndex) % 6 : 1 + (index + replica) % 2;
      placements.push({ id: `${owner.id}@${node.id}`, ownerId: owner.id, nodeId: node.id, pods });
    }
  }
}

const standalonePods: Pod[] = [
  { id: 'storefront-direct-pod-01', name: 'debug-shell', ip: '10.128.250.10', namespace: 'storefront', node: 'worker-01' },
  { id: 'storefront-direct-pod-02', name: 'migration-runner', ip: '10.128.250.11', namespace: 'storefront', node: 'worker-06' },
  { id: 'storefront-direct-pod-03', name: 'legacy-web', ip: '10.128.250.12', namespace: 'storefront', node: 'worker-09' },
  { id: 'payments-direct-pod', name: 'payment-replay', ip: '10.128.250.20', namespace: 'payments', node: 'worker-03' },
  { id: 'data-platform-direct-pod', name: 'ad-hoc-export', ip: '10.128.250.21', namespace: 'data-platform', node: 'worker-08' },
  { id: 'observability-direct-pod', name: 'trace-shell', ip: '10.128.250.22', namespace: 'observability', node: 'worker-02' },
  { id: 'search-direct-pod', name: 'index-repair', ip: '10.128.250.23', namespace: 'search', node: 'worker-10' },
  { id: 'sandbox-direct-pod', name: 'scratchpad', ip: '10.128.250.24', namespace: 'sandbox-01', node: 'worker-04' },
];

const inventory = createInventory({
  nodes, owners, placements, standalonePods, externals, namespaceNames: profiles.map(profile => profile.name),
});
const flows: TrafficFlow[] = [];
const sourceCursor = new Map<string, number>();
const destinationCursor = new Map<string, number>();

function mockEndpoint(id: string, cursor: Map<string, number>) {
  const peer = inventory.endpoint(id);
  if (peer.kind === 'external') return peer;
  const placedPods = inventory.podsForPlacement(id);
  const index = cursor.get(id) ?? 0;
  cursor.set(id, (index + 1) % placedPods.length);
  return placedPods[index];
}

function addFlow(source: string, destination: string, mbps: number, drops: number, rttMs: number | null, cause?: string, dns?: DnsObservation) {
  flows.push(makeFlow(flows.length, mockEndpoint(source, sourceCursor), mockEndpoint(destination, destinationCursor),
    mbps, drops, rttMs, cause, dns));
}

function firstPlacement(namespace: string, name: string) {
  return inventory.placementsFor(`${namespace}/${name}`)[0].id;
}

addFlow('external-internet', firstPlacement('ingress-system', 'public-router'), 1480, 0, 42);
addFlow(firstPlacement('ingress-system', 'public-router'), firstPlacement('storefront', 'web-gateway'), 1130, 0, 7);
addFlow(firstPlacement('storefront', 'checkout-api'), firstPlacement('payments', 'payments-api'), 640, 0, 12);
addFlow(firstPlacement('storefront', 'cart-api'), firstPlacement('payments', 'settlement'), 8.4, 23, 86, 'Receive buffer full');
addFlow(firstPlacement('payments', 'payments-api'), 'external-partner', 21.5, 58, null, 'Egress policy denied');
addFlow(firstPlacement('data-platform', 'backup-writer'), 'external-storage', 845, 0, 31);
addFlow('external-corp', firstPlacement('ingress-system', 'private-router'), 274, 0, 24);
addFlow(firstPlacement('observability', 'otel-collector'), 'external-saas', 16.2, 4, 129, 'Transmit queue full');
addFlow(firstPlacement('ingress-system', 'public-router'), 'external-internet', 922, 0, 50);

for (const [index, router] of inventory.placementsFor('ingress-system/public-router').slice(1).entries()) {
  addFlow('external-internet', router.id, 760 / (index + 1), 0, 38 + index * 4);
  addFlow(router.id, 'external-internet', 480 / (index + 1), 0, 43 + index * 5);
}

addFlow('external-corp', firstPlacement('identity', inventory.ownersFor('identity')[0].name), 36, 0, 28);
addFlow(firstPlacement('ingress-system', 'private-router'), 'external-corp', 68, 0, 27);
addFlow(firstPlacement('data-platform', 'data-warehouse'), 'external-storage', 146, 0, 33);
addFlow('external-storage', firstPlacement('data-platform', 'data-warehouse'), 42, 0, 35);
addFlow(firstPlacement('observability', 'alert-router'), 'external-saas', 1.2, 0, 122);
addFlow(firstPlacement('preview-435', 'preview-api-01'), 'external-registry', 4.8, 0, 66);
addFlow(firstPlacement('preview-436', 'preview-api-01'), 'external-registry', 2.6, 0, 71);
addFlow(firstPlacement('fulfillment', inventory.ownersFor('fulfillment')[0].name), 'external-webhook', 0.16, 7, null, 'Egress policy denied');

for (const [index, placement] of placements.entries()) {
  if (index % 5 === 4) continue;
  const source = inventory.endpoint(placement.id);
  if (source.kind !== 'workload') continue;
  const peers = inventory.ownersFor(source.namespace);
  const peer = peers[(index * 13 + 1) % peers.length];
  const targets = inventory.placementsFor(peer.id);
  const dns = index % 6 === 0;
  const sharedService = index % 11 === 2 ? ['identity', 'search', 'observability'][index % 3] : null;
  const destination = dns
    ? firstPlacement('kube-system', 'cluster-dns')
    : sharedService ? inventory.placementsFor(inventory.ownersFor(sharedService)[0].id)[0].id : targets[index % targets.length].id;
  if (destination === placement.id) continue;
  const incident = index % 131 === 53;
  const rate = Math.round((1 + (index * 37 % 140) ** 1.28 / 11) * 10) / 10;
  if (dns) {
    addFlow(destination, placement.id, rate / 40, incident ? 1 + index % 13 : 0, null,
      incident ? 'Receive buffer full' : undefined, mockDns(index / 6, source.namespace));
  } else {
    addFlow(placement.id, destination, rate, incident ? 1 + index % 13 : 0,
      incident ? 65 + index % 81 : 5 + index % 26, incident ? 'Receive buffer full' : undefined);
  }
}

// Add a second, lower-volume traffic layer so the default view exercises
// bundled cables across more namespaces and nodes instead of concentrating on
// only the largest application paths.
for (let index = 0; index < placements.length; index += 3) {
  const source = placements[index];
  const destination = placements[(index * 29 + 17) % placements.length];
  if (!source || !destination || source.id === destination.id) continue;
  const drops = index % 41 === 0 ? 2 + index % 11 : 0;
  addFlow(source.id, destination.id, Math.round((12 + (index * 19) % 220) * 10) / 10, drops,
    drops ? 72 + index % 58 : 9 + index % 34, drops ? 'Receive buffer full' : undefined);
  if (index % 10 === 0) {
    const external = externals[(index / 10) % externals.length];
    addFlow(source.id, external.id, Math.round((4 + (index * 7) % 90) * 10) / 10, 0, 18 + index % 70);
  }
}

// Keep DNS visible in the default Top 100 traffic view as well as in the
// dedicated DNS metric. These represent busy resolver paths, with realistic
// latency/error variation rather than synthetic traffic without observations.
const dnsPlacement = firstPlacement('kube-system', 'cluster-dns');
for (let index = 0; index < 18; index += 1) {
  const source = placements[(index * 17 + 5) % placements.length];
  if (!source || source.id === dnsPlacement) continue;
  const sourcePeer = inventory.endpoint(source.id);
  const dns = mockDns(200 + index, sourcePeer.kind === 'workload' ? sourcePeer.namespace : undefined);
  addFlow(source.id, dnsPlacement, 220 + index * 12, index % 11 === 0 ? 2 : 0, null,
    index % 11 === 0 ? 'Resolver queue pressure' : undefined, dns);
}

export const defaultSnapshot: Topology = { ...inventory, flows };

const randomKinds: WorkloadKind[] = ['Deployment', 'DaemonSet', 'ReplicaSet', 'StatefulSet', 'CronJob'];
const environments = ['prod', 'staging', 'dev', 'preview'];
const zones = ['zone-a', 'zone-b', 'zone-c'];
const zoneRegions: Record<string, string> = { 'zone-a': 'region-east', 'zone-b': 'region-east', 'zone-c': 'region-west' };
const incidents = ['Receive buffer full', 'Transmit queue full', 'Egress policy denied'];

export function generateMockSnapshot(random = Math.random): Topology {
  const number = (max: number) => Math.floor(random() * max);
  const pick = <T>(items: readonly T[]) => items[number(items.length)];
  const pickBusy = <T>(items: readonly T[]) => items[Math.floor(random() ** 2 * items.length)];
  const [nodeCount, namespaceCount, ownerCount, podCount, externalCount, flowCount] =
    Array.from({ length: 6 }, () => number(1000) + 1);

  const nodes = Array.from({ length: nodeCount }, (_, index) => {
    const zone = pick(zones);
    return { id: `node-${index + 1}`, name: `worker-${String(index + 1).padStart(3, '0')}`, zone,
      region: zoneRegions[zone] ?? 'unknown' };
  });
  const namespaceNames = Array.from({ length: namespaceCount }, (_, index) =>
    `${pick(teams)}-${pick(environments)}-${index + 1}`);
  const owners = Array.from({ length: ownerCount }, (_, index): WorkloadOwner => {
    const namespace = pickBusy(namespaceNames);
    const name = `${pick(components)}-${index + 1}`;
    return { id: `${namespace}/${name}`, namespace, name, kind: pick(randomKinds) };
  });

  const placements = new Map<string, Placement>();
  for (let index = 0; index < podCount; index++) {
    const owner = pickBusy(owners);
    const node = pickBusy(nodes);
    const id = `${owner.id}@${node.id}`;
    const placement = placements.get(id);
    if (placement) {
      placement.pods++;
      if (owner.kind === 'DaemonSet') owner.kind = 'Deployment';
    } else {
      placements.set(id, { id, ownerId: owner.id, nodeId: node.id, pods: 1 });
    }
  }

  // Use distinct addresses in the benchmark-testing range for the simulated peers.
  const ipOffset = number(256 * 254);
  const externalPeers = Array.from({ length: externalCount }, (_, index): ExternalPeer => {
    const slot = (ipOffset + index * 257) % (256 * 254);
    return { id: `external-${index + 1}`, name: `External peer ${index + 1}`, category: pick(externals).category,
      ip: `198.18.${Math.floor(slot / 254)}.${slot % 254 + 1}` };
  });
  const snapshot = createInventory({ nodes, namespaceNames, owners, placements: [...placements.values()], externals: externalPeers });
  // Give every generated pod a baseline observation so large random
  // snapshots do not contain mostly idle owners/namespaces. Random flows are
  // added afterwards to preserve hotspots, drops, DNS, and external traffic.
  const coverageFlows = snapshot.pods.map((pod, index) => {
    const external = index % 7 === 0;
    const destination = external ? pickBusy(snapshot.externals) : snapshot.pods[(index + 1) % snapshot.pods.length];
    const mbps = Math.round(10 ** (random() * 3.8)) / 100;
    const drops = index % 29 === 0 ? number(40) + 1 : 0;
    const rtt = index % 17 === 0 ? null : number(120) + 1;
    const dns = index % 23 === 0 ? mockDns(index, pod.namespace) : undefined;
    return makeFlow(index, pod, destination, dns ? mbps / 40 : mbps, drops, dns ? null : rtt,
      drops ? pick(incidents) : undefined, dns);
  });
  const flows = [...coverageFlows, ...Array.from({ length: flowCount }, (_, offset) => {
    const index = coverageFlows.length + offset;
    const direction = number(3);
    const source = direction === 1 ? pickBusy(snapshot.externals) : pickBusy(snapshot.pods);
    const destination = direction === 2 ? pickBusy(snapshot.externals) : pickBusy(snapshot.pods);
    const mbps = Math.round(10 ** (random() * 5.4)) / 100;
    const drops = random() < 0.18 ? number(100) + 1 : 0;
    const rtt = random() < 0.22 ? null : number(drops ? 550 : 170) + 1;
    const dns = index % 7 === 6 ? mockDns(Math.floor(index / 7), 'namespace' in destination ? destination.namespace : undefined) : undefined;
    return makeFlow(index, source, destination, dns ? mbps / 40 : mbps, drops, dns ? null : rtt,
      drops ? pick(incidents) : undefined, dns);
  })];
  return { ...snapshot, flows };
}
