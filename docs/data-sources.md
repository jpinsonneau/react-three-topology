# Data sources and authentication

The viewer has two inventory modes: **Kubernetes** and **Mocks**. In Kubernetes mode, the source dialog independently enables the Kubernetes API, Prometheus, and Loki. A source that is not detected stays visible as unavailable so its capability can be checked again after configuration changes.

## What each source provides

| Source | Data |
| --- | --- |
| Kubernetes API | Nodes, namespaces, pods, workload owners, placements, health, storage, policy, scheduling, and application details |
| `metrics.k8s.io` | CPU and memory usage when exposed by Metrics Server or the cluster metrics API |
| Prometheus | CPU/memory telemetry when available, node and platform signals, and NetObserv traffic, drops, RTT, DNS, and external metrics |
| Loki | NetObserv flow-record enrichment such as TLS observations, DNS names, external IPs, and packet metadata |

Prometheus and Loki can also build a topology from observed traffic when the Kubernetes API is disabled. In that mode, inventory is inferred from telemetry labels and may be incomplete compared with Kubernetes API discovery.

## Browser request paths

The app uses configurable same-origin prefixes:

- Kubernetes API: `/kube-api` by default.
- Prometheus: `/prometheus-api` by default.
- Loki: `/loki-api` by default.

For local development, Vite forwards Kubernetes API calls to `kubectl proxy`; Prometheus calls can use the Kubernetes `services/proxy` API. For the standalone OpenShift image, `app/server/cluster-proxy.mjs` sends requests from the server pod to the Kubernetes API, Thanos Querier, and Loki. It reads the mounted service-account token and CA on the server. Credentials are never placed in browser storage or sent to the frontend.

The OpenShift Console build can instead use the Console backend proxy. Example proxy configuration and RBAC are in [`deploy/openshift/`](../deploy/openshift/). The OpenShift proxy uses the logged-in user's authorization server-side; the browser receives only the proxied response.

## Capability detection

Kubernetes API discovery checks API groups and the preferred `metrics.k8s.io` version. Prometheus detection reads the metric-name endpoint and checks for NetObserv metric families. Loki detection checks its build information endpoint. Optional query failures do not invalidate a successful Kubernetes inventory load; the app reports which source is unavailable and retains the last usable snapshot while refreshing.

For example NetObserv FlowCollector settings that enable packet drops, DNS, RTT, and TLS for a test cluster, see [`deploy/openshift/netobserv-flowcollector.yaml`](../deploy/openshift/netobserv-flowcollector.yaml). The demo Loki manifest is for development only.
