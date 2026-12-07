import React from 'react';
import { registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import { App } from '../../prototype/src/App';
import { configureKubernetesEndpoints } from '../../prototype/src/kubernetes';
import '../../prototype/src/styles.css';

const hostConfig = globalThis as {
  __KUBERNETES_TOPOLOGY_PROMETHEUS__?: string;
  __KUBERNETES_TOPOLOGY_LOKI__?: string;
};

// Headlamp already owns the authenticated Kubernetes session. The topology
// data client therefore uses Headlamp's same-origin API endpoint instead of
// shipping a token or running a second proxy in the plugin.
configureKubernetesEndpoints({
  apiPrefix: '',
  // These can be supplied by the host when a Prometheus/Loki proxy is
  // installed. Kubernetes API mode remains fully functional without them.
  prometheusPrefix: hostConfig.__KUBERNETES_TOPOLOGY_PROMETHEUS__ ?? '/api/prometheus',
  lokiPrefix: hostConfig.__KUBERNETES_TOPOLOGY_LOKI__ ?? '/api/loki',
});

function NetworkTopologyPage() {
  return <App
    kubernetesAvailable
    initialDataSource="kubernetes"
    initialSourceSettings={{
      kubernetes: true,
      prometheus: Boolean(hostConfig.__KUBERNETES_TOPOLOGY_PROMETHEUS__),
      loki: Boolean(hostConfig.__KUBERNETES_TOPOLOGY_LOKI__),
    }}
  />;
}

registerSidebarEntry({
  parent: null,
  name: 'network-topology-3d',
  label: 'Network topology',
  url: '/network-topology',
  icon: 'mdi:vector-combine',
});

registerRoute({
  path: '/network-topology',
  sidebar: 'network-topology-3d',
  name: 'network-topology-3d',
  exact: true,
  component: NetworkTopologyPage,
});
