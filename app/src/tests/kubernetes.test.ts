import { describe, expect, it, vi } from 'vitest';
import { buildTopologyFromKubernetes, detectKubernetesCapabilities, loadKubernetesSnapshot, loadNetobservTelemetry } from '../adapters/kubernetes';
import { createInventory } from '../models/topology';

describe('Kubernetes inventory adapter', () => {
  it('maps nodes, workload owners, placements, and direct pods', () => {
    const snapshot = buildTopologyFromKubernetes({
      nodes: [{ metadata: { name: 'worker-a', labels: { 'topology.kubernetes.io/zone': 'zone-a', 'topology.kubernetes.io/region': 'region-1' } } }],
      namespaces: [{ metadata: { name: 'storefront' } }],
      workloads: [{ kind: 'ReplicaSet', items: [{ metadata: { name: 'web-abc', namespace: 'storefront', ownerReferences: [{ kind: 'Deployment', name: 'web' }] } }] },
        { kind: 'Deployment', items: [{ metadata: { name: 'web', namespace: 'storefront' } }] }],
      pods: [
        { metadata: { name: 'web-abc-1', namespace: 'storefront', ownerReferences: [{ kind: 'ReplicaSet', name: 'web-abc' }] }, spec: { nodeName: 'worker-a' }, status: { podIP: '10.0.0.1' } },
        { metadata: { name: 'debug', namespace: 'storefront' }, spec: { nodeName: 'worker-a' }, status: {} },
      ],
    });

    expect(snapshot.nodes).toEqual([{ id: 'worker-a', name: 'worker-a', zone: 'zone-a', region: 'region-1' }]);
    expect(snapshot.owners).toEqual([{ id: 'storefront/web', name: 'web', namespace: 'storefront', kind: 'Deployment' }]);
    expect(snapshot.podsForOwner('storefront/web').map(pod => pod.name)).toEqual(['web-abc-1']);
    expect(snapshot.directPodsForNamespace('storefront').map(pod => pod.name)).toEqual(['debug']);
    expect(snapshot.podsForNode('worker-a')).toHaveLength(2);
  });

  it('keeps unassigned and unknown-owner pods as direct resources', () => {
    const snapshot = buildTopologyFromKubernetes({
      nodes: [], namespaces: [{ metadata: { name: 'default' } }],
      pods: [{ metadata: { name: 'pending', namespace: 'default', ownerReferences: [{ kind: 'Unsupported', name: 'controller' }] }, status: {} }],
    });
    expect(snapshot.directPodsForNamespace('default')[0]).toMatchObject({ name: 'pending', node: 'unassigned' });
    expect(snapshot.directPodsForNamespace('default')[0].ip).toMatch(/^pod-/);
  });

  it('preserves workload and node health from Kubernetes status', () => {
    const snapshot = buildTopologyFromKubernetes({
      nodes: [{ metadata: { name: 'worker-a' }, status: { conditions: [{ type: 'Ready', status: 'True' }] } }],
      namespaces: [{ metadata: { name: 'storefront' } }],
      workloads: [{ kind: 'Deployment', items: [{ metadata: { name: 'web', namespace: 'storefront' }, spec: { replicas: 2 }, status: { replicas: 2, availableReplicas: 1, unavailableReplicas: 1 } }] }],
      pods: [],
    });
    expect(snapshot.nodes[0].health).toMatchObject({ ready: true });
    expect(snapshot.health).toBeUndefined();
    expect(snapshot.owners).toEqual([{ id: 'storefront/web', name: 'web', namespace: 'storefront', kind: 'Deployment' }]);
  });

  it('ignores stale placements whose node disappeared during the API snapshot', () => {
    const snapshot = createInventory({
      nodes: [{ id: 'worker-a', name: 'worker-a', zone: 'zone-a' }],
      namespaceNames: ['storefront'],
      owners: [{ id: 'storefront/web', name: 'web', namespace: 'storefront', kind: 'Deployment' }],
      placements: [{ id: 'storefront/web@deleted-node', ownerId: 'storefront/web', nodeId: 'deleted-node', pods: 1 }],
      externals: [],
    });
    expect(snapshot.placementsFor('storefront/web')).toEqual([]);
    expect(snapshot.floorsForNode('worker-a')).toEqual([]);
  });

  it('detects the Kubernetes and metrics APIs from discovery responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo) => {
      const path = String(input);
      const body = path.endsWith('/version') ? { gitVersion: 'v1.30.0' } :
        path.endsWith('/api/v1') ? { resources: [{ name: 'pods' }] } :
          path.endsWith('/apis') ? { groups: [{ name: 'apps' }, { name: 'metrics.k8s.io' }] } :
            path.endsWith('/metrics.k8s.io/v1') ? { resources: [{ name: 'pods' }] } : {};
      const prometheusBody = path.endsWith('/label/__name__/values') ? { status: 'success', data: ['netobserv_workload_egress_bytes_total'] } : body;
      return { ok: true, json: async () => prometheusBody } as Response;
    }));
    const capabilities = await detectKubernetesCapabilities();
    expect(capabilities.kubernetesApi).toBe(true);
    expect(capabilities.metricsApi).toBe(true);
    expect(capabilities.metricsApiVersion).toBe('v1');
    expect(capabilities.prometheusApi).toBe(true);
    expect(capabilities.netobserv).toBe(true);
    expect(capabilities.resources).toEqual(new Set(['pods', 'apps', 'metrics.k8s.io']));
    vi.unstubAllGlobals();
  });

  it('uses the metrics API version advertised by discovery without probing unsupported versions', async () => {
    const requested: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo) => {
      const path = String(input);
      requested.push(path);
      const body = path.endsWith('/version') ? { gitVersion: 'v1.36.0' } :
        path.endsWith('/api/v1') ? { resources: [{ name: 'pods' }] } :
          path.endsWith('/apis') ? { groups: [{ name: 'metrics.k8s.io', preferredVersion: { groupVersion: 'metrics.k8s.io/v1beta1' } }] } :
            path.endsWith('/metrics.k8s.io/v1beta1') ? { resources: [{ name: 'pods' }] } :
              path.endsWith('/label/__name__/values') ? { status: 'success', data: [] } : {};
      return { ok: true, json: async () => body } as Response;
    }));
    const capabilities = await detectKubernetesCapabilities();
    expect(capabilities.metricsApiVersion).toBe('v1beta1');
    expect(requested.some(path => path.endsWith('/metrics.k8s.io/v1'))).toBe(false);
    vi.unstubAllGlobals();
  });

  it('rejects malformed required inventory lists with a datasource error', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo) => {
      const path = String(input);
      const body = path.endsWith('/version') ? { gitVersion: 'v1.30.0' } :
        path.endsWith('/api/v1') ? { resources: [{ name: 'pods' }] } :
          path.endsWith('/apis') ? { groups: [] } :
            path.endsWith('/label/__name__/values') ? { status: 'success', data: [] } :
              path.endsWith('/nodes') ? { items: [{}] } : { items: [] };
      return { ok: true, json: async () => body } as Response;
    }));

    await expect(loadKubernetesSnapshot({ prometheus: false, loki: false })).rejects.toThrow('invalid Kubernetes resource list');
    vi.unstubAllGlobals();
  });

  it('normalizes NetObserv workload metrics into topology flows', async () => {
    const snapshot = buildTopologyFromKubernetes({
      nodes: [{ metadata: { name: 'worker-a' } }],
      namespaces: [{ metadata: { name: 'storefront' } }],
      workloads: [{ kind: 'Deployment', items: [{ metadata: { name: 'web', namespace: 'storefront' } }] }],
      pods: [{ metadata: { name: 'web-1', namespace: 'storefront', ownerReferences: [{ kind: 'Deployment', name: 'web' }] }, spec: { nodeName: 'worker-a' }, status: { podIP: '10.0.0.1' } }],
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ status: 'success', data: {
      result: [{ metric: {
        SrcK8S_Namespace: 'storefront', SrcK8S_OwnerName: 'web', SrcK8S_OwnerType: 'Deployment',
        DstK8S_Namespace: 'storefront', DstK8S_OwnerName: 'web', DstK8S_OwnerType: 'Deployment',
      }, value: [1, '1250000'] }],
    } }) } as Response)));
    const result = await loadNetobservTelemetry(snapshot, {
      kubernetesApi: true, metricsApi: false, resources: new Set(), prometheusApi: true,
      prometheusMetrics: new Set(['netobserv_workload_egress_bytes_total', 'netobserv_workload_drop_packets_total', 'netobserv_workload_rtt_seconds', 'netobserv_workload_dns_latency_seconds']),
      netobserv: true,
    });
    expect(result.flows).toHaveLength(1);
    expect(result.flows[0]).toMatchObject({ mbps: 10, drops: 1250000, rttMs: 1250000000, dns: { latencyMs: 1250000000 } });
    vi.unstubAllGlobals();
  });

  it('enriches metric flows with TLS observations from Loki', async () => {
    const snapshot = buildTopologyFromKubernetes({
      nodes: [{ metadata: { name: 'worker-a' } }],
      namespaces: [{ metadata: { name: 'storefront' } }],
      workloads: [{ kind: 'Deployment', items: [{ metadata: { name: 'web', namespace: 'storefront' } }] }],
      pods: [{ metadata: { name: 'web-1', namespace: 'storefront', ownerReferences: [{ kind: 'Deployment', name: 'web' }] }, spec: { nodeName: 'worker-a' }, status: { podIP: '10.0.0.1' } }],
    });
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo) => {
      const path = String(input);
      if (path.includes('/loki/')) return { ok: true, json: async () => ({ data: { result: [{
        stream: { service_name: 'netobserv-flowcollector' },
        values: [['1', JSON.stringify({ SrcK8S_Namespace: 'storefront', SrcK8S_OwnerName: 'web', SrcK8S_OwnerType: 'Deployment', DstK8S_Namespace: 'storefront', DstK8S_OwnerName: 'web', DstK8S_OwnerType: 'Deployment', TLSVersion: 'TLS1.3', TLSFlags: ['Handshake'], TLSGroup: 'X25519', TLSTypes: ['ClientHello'], Udns: ['api.storefront.svc.cluster.local'], Proto: 6, SrcPort: 443, DstPort: 51000, Bytes: 1200, Packets: 8, Interfaces: ['eth0'], PktDropLatestDropCause: 'SKB_DROP_REASON_TEST' })]],
      }] } }) } as Response;
      return { ok: true, json: async () => ({ status: 'success', data: { result: [{ metric: {
        SrcK8S_Namespace: 'storefront', SrcK8S_OwnerName: 'web', SrcK8S_OwnerType: 'Deployment',
        DstK8S_Namespace: 'storefront', DstK8S_OwnerName: 'web', DstK8S_OwnerType: 'Deployment',
      }, value: [1, '1250000'] }] } }) } as Response;
    }));
    const result = await loadNetobservTelemetry(snapshot, {
      kubernetesApi: true, metricsApi: false, resources: new Set(), prometheusApi: true,
      prometheusMetrics: new Set(['netobserv_workload_egress_bytes_total']), netobserv: true,
    });
    expect(result.flows[0].tls).toEqual({ versions: ['TLS1.3'], flags: ['Handshake'], groups: ['X25519'], packetTypes: ['ClientHello'] });
    expect(result.flows[0].dns?.name).toBe('api.storefront.svc.cluster.local');
    expect(result.flows[0].loki).toMatchObject({ protocol: 'TCP', sourcePort: 443, destinationPort: 51000, bytes: 1200, packets: 8, interfaces: ['eth0'], dropCause: 'SKB_DROP_REASON_TEST' });
    vi.unstubAllGlobals();
  });

  it('collapses unknown external endpoints and prefers observed IPs', async () => {
    const snapshot = buildTopologyFromKubernetes({ nodes: [], namespaces: [] , pods: [] });
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo) => {
      if (String(input).includes('/loki/')) return { ok: true, json: async () => ({ data: { result: [] } }) } as Response;
      return { ok: true, json: async () => ({ status: 'success', data: { result: [{ metric: { SrcAddr: '203.0.113.10', DstAddr: '203.0.113.10' }, value: [1, '100'] }] } }) } as Response;
    }));
    const result = await loadNetobservTelemetry(snapshot, {
      kubernetesApi: true, metricsApi: false, resources: new Set(), prometheusApi: true,
      prometheusMetrics: new Set(['netobserv_workload_egress_bytes_total']), netobserv: true,
    });
    expect(result.externals).toEqual([expect.objectContaining({ id: 'external:203.0.113.10', name: '203.0.113.10', ip: '203.0.113.10' })]);
    vi.unstubAllGlobals();
  });
});
