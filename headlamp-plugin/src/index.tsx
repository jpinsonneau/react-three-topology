import React from 'react';
import { registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import { useTheme } from '@mui/material/styles';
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
  // Headlamp proxies Kubernetes requests under /clusters/<cluster>. Raw
  // /api/v1 requests are handled by the Headlamp SPA and never reach the
  // selected Kubernetes API server.
  // Read the route directly instead of importing Headlamp's internal cluster
  // helper. The helper is not part of the runtime plugin export surface in
  // all Headlamp versions and can otherwise leave the route component with an
  // undefined function at runtime.
  const cluster = window.location.pathname.match(/\/c\/([^/]+)/)?.[1];
  const apiPrefix = cluster ? `/clusters/${encodeURIComponent(cluster)}` : '/api';
  configureKubernetesEndpoints({ apiPrefix });
  const theme = useTheme();
  const hostRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    // Headlamp wraps plugin routes in a max-width MUI Container. The topology
    // is an application workspace and should use all of that content area.
    const container = hostRef.current?.closest('.MuiContainer-root');
    const outerMain = hostRef.current?.closest('main');
    container?.classList.add('topology-embedded-container');
    outerMain?.classList.add('topology-embedded-main');
    return () => {
      container?.classList.remove('topology-embedded-container');
      outerMain?.classList.remove('topology-embedded-main');
    };
  }, []);
  return <div ref={hostRef} className="topology-root" data-theme={theme.palette.mode} data-embedded="true">
    <App
      kubernetesAvailable
      embedded
      initialDataSource="kubernetes"
      initialSourceSettings={{
        kubernetes: true,
        prometheus: Boolean(hostConfig.__KUBERNETES_TOPOLOGY_PROMETHEUS__),
        loki: Boolean(hostConfig.__KUBERNETES_TOPOLOGY_LOKI__),
      }}
    />
  </div>;
}

registerSidebarEntry({
  parent: null,
  name: 'network-topology-3d',
  label: '3D topology',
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
