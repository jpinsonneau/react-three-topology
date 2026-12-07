# Kubernetes topology prototype

Run from the repository root:

```sh
npm --prefix prototype ci
npm --prefix prototype run dev
```

Open the URL printed by Vite. Run `npm --prefix prototype run build` to type-check and build the static site into `prototype/dist`.

## Run against Kubernetes

The default `dev` command remains mock-only and does not require a cluster. To use the current `kubectl` context, run:

```sh
npm --prefix prototype run dev:kubernetes
```

This starts `kubectl proxy` on port 8001 and configures the Vite app to discover and read the Kubernetes API through a same-origin proxy. To use a local kind cluster whose context is `kind-kind`, run:

```sh
npm --prefix prototype run dev:kind
```

The real-data mode loads nodes, namespaces, pods, workload owners, zones, regions, and pod placements. It also detects whether `metrics.k8s.io` is available and exposes that capability in the Kubernetes refresh button. Network traffic remains empty when no Prometheus/NetObserv endpoint is configured. The account used by `kubectl` must be allowed to list nodes, namespaces, pods, and workload resources.

To enable Prometheus and NetObserv data locally, expose Prometheus as a Kubernetes Service and configure the Kubernetes API Service proxy path:

```sh
PROMETHEUS_NAMESPACE=monitoring \
PROMETHEUS_SERVICE=prometheus \
PROMETHEUS_PORT=9090 \
npm --prefix prototype run dev:kubernetes
```

For OpenShift’s monitoring stack, an example is:

```sh
PROMETHEUS_NAMESPACE=openshift-monitoring \
PROMETHEUS_SERVICE=prometheus-k8s \
PROMETHEUS_PORT=9091 \
PROMETHEUS_SCHEME=https \
npm --prefix prototype run dev:kubernetes
```

The browser calls only the same-origin `/prometheus-api`. Vite rewrites it to the Kubernetes API Service proxy, and `kubectl proxy` authenticates that request with the active kubeconfig context. For the OpenShift Console plugin, set `VITE_PROMETHEUS_API_PREFIX` to the Console backend proxy URL instead, such as `/api/proxy/plugin/<plugin-name>/<proxy-alias>`; the browser still receives no token.

Configuration examples are in [config/console-plugin-prometheus-proxy.yaml](config/console-plugin-prometheus-proxy.yaml) and [config/kubernetes-prometheus-proxy-rbac.yaml](config/kubernetes-prometheus-proxy-rbac.yaml). The OpenShift example uses `authorization: UserToken`, which makes the Console backend forward the logged-in user’s token server-side. The Kubernetes example grants only `get` on the selected `services/proxy` resource.

The adapter detects Prometheus through its metric-name endpoint, then detects NetObserv by the presence of `netobserv_*` metrics. It uses `metrics.k8s.io` for CPU and memory, and NetObserv workload metrics for traffic, packet drops, RTT, and DNS latency when those metrics are enabled. Missing optional metrics remain unavailable rather than being replaced with mock values. The predefined DNS metrics provide counts and latency, but not DNS response codes, so response status is shown as unknown unless a custom FlowMetric supplies it. NetObserv aggregate metrics require the corresponding `FlowCollector` features and metric include-list entries.

### OpenShift Console plugin

The OpenShift deployment scaffold is [config/openshift-console-plugin.yaml](config/openshift-console-plugin.yaml). It creates an HTTPS frontend Service using an OpenShift serving certificate and a normal OpenShift Route at `/network-topology`, so users can reach the custom page without installing a dynamic Console plugin. It also contains an optional ConsolePlugin proxy alias for the OpenShift Thanos Querier. Build the frontend with the Console API prefixes using:

```sh
npm run prototype:build:openshift-console
```

Build the image with [Dockerfile.openshift](Dockerfile.openshift), replace the example image in the manifest, and apply the manifest. OpenShift assigns a host to the Route unless `spec.host` is set; the page is then available at `https://<route-host>/network-topology`. The ConsolePlugin is optional and only needs to be enabled in the console operator configuration when Console integration is desired. The Console-backed build uses `/api/kubernetes` for inventory and `/api/proxy/plugin/kubernetes-topology/prometheus` for Prometheus. The Console backend handles those tokens; the frontend never receives or stores them. The nginx TLS configuration is in [config/nginx-console.conf](config/nginx-console.conf).

The Route serves the current prototype frontend as a normal custom page. A production dynamic-plugin route is still optional and would additionally package the React entrypoint with `@openshift-console/dynamic-plugin-sdk-webpack` and expose it through a generated `plugin-manifest.json`.

### OpenShift standalone deployment

For any OpenShift cluster, use [config/openshift-standalone.yaml](config/openshift-standalone.yaml). This is the standalone custom-page deployment: it creates the service account, read-only Kubernetes and `metrics.k8s.io` permissions, the OpenShift monitoring permission, an HTTPS Service, and a Route at `/network-topology`. The server-side proxy in [server/cluster-proxy.mjs](server/cluster-proxy.mjs) reads the pod's mounted ServiceAccount token and CA, queries the Kubernetes API and the OpenShift Thanos Querier, and never sends credentials to the browser.

Build and publish the image, replace the placeholder image in `config/openshift-standalone.yaml`, then apply it:

```sh
npm run prototype:build:openshift
docker build -f prototype/Dockerfile.openshift-standalone -t quay.io/<org>/kubernetes-topology:<tag> prototype
docker push quay.io/<org>/kubernetes-topology:<tag>
sed -i 's#quay.io/example/kubernetes-topology:latest#quay.io/<org>/kubernetes-topology:<tag>#' prototype/config/openshift-standalone.yaml
oc apply -f prototype/config/openshift-standalone.yaml
oc get route kubernetes-topology -n kubernetes-topology
```

The image can also be built by CI and deployed with `oc set image`. The default Prometheus target is `https://thanos-querier.openshift-monitoring.svc:9091`; override `PROMETHEUS_URL` only when the cluster uses a different in-cluster endpoint. Review the `cluster-monitoring-view` binding against the cluster's least-privilege policy before production use. The direct Route does not require the OpenShift console or a dynamic plugin; the optional ConsolePlugin manifest remains available when embedding the page into the console is desired.

For repeatable installations, the equivalent Helm chart is in [helm/kubernetes-topology](helm/kubernetes-topology). It parameterizes the image, Route, service-account RBAC, Prometheus/Loki endpoints, serving certificate, and optional NetworkPolicy:

```sh
helm upgrade --install kubernetes-topology ./prototype/helm/kubernetes-topology \
  --namespace kubernetes-topology --create-namespace \
  --set image.repository=quay.io/<org>/kubernetes-topology \
  --set image.tag=<tag>
```

For a cluster-local build without Quay credentials, create a binary Docker build in the target project and use the internal image registry:

```sh
oc -n kubernetes-topology new-build --binary --strategy=docker \
  --name=kubernetes-topology --to=kubernetes-topology:latest
oc -n kubernetes-topology patch buildconfig/kubernetes-topology --type=merge \
  -p '{"spec":{"strategy":{"dockerStrategy":{"dockerfilePath":"Dockerfile.openshift-standalone"}}}}'
oc -n kubernetes-topology start-build kubernetes-topology \
  --from-dir=prototype --follow
oc -n kubernetes-topology set image deployment/kubernetes-topology \
  topology=image-registry.openshift-image-registry.svc:5000/kubernetes-topology/kubernetes-topology:latest
oc -n kubernetes-topology rollout status deployment/kubernetes-topology
```

### NetObserv and demo Loki

An OpenShift test cluster can install Network Observability from the Red Hat catalog with [config/netobserv-install.yaml](config/netobserv-install.yaml), then apply [config/netobserv-flowcollector.yaml](config/netobserv-flowcollector.yaml). The FlowCollector uses eBPF sampling `1` (every packet), enables `PacketDrop`, `DNSTracking`, `FlowRTT`, and `TLSTracking`, publishes workload traffic/drop/RTT/DNS metrics, and enables the Prometheus querier. The same FlowCollector enables NetObserv's development-only monolithic demo Loki; do not use `installDemoLoki` for production clusters. The application reads metrics through the authenticated `/api/prometheus` proxy and packet-level TLS observations through the server-side `/api/loki` proxy. Apply [config/netobserv-loki-access.yaml](config/netobserv-loki-access.yaml) when NetworkPolicy is enabled so only the topology service account's namespace can reach Loki. Flow details and cable hover cards expose TLS versions, flags, groups/ciphers, and packet types when those fields are present in the collector records.

### Initial integration plan status

1. Kubernetes inventory provider — implemented in `src/kubernetes.ts`.
2. Kubernetes capability discovery — implemented for API discovery and `metrics.k8s.io`.
3. Resource metrics — CPU and memory are loaded from `metrics.k8s.io`.
4. Prometheus provider — implemented through the Kubernetes or OpenShift proxy prefix.
5. NetObserv provider — implemented for traffic, drops, RTT, DNS latency, DNS flow counts, and optional external metrics.
6. OpenShift integration — HTTPS service, serving certificate, direct custom Route, server-side Kubernetes/Prometheus authentication, optional ConsolePlugin proxy, Thanos integration, and ROSA build/deployment configuration are provided in `config/`, `server/cluster-proxy.mjs`, and the Dockerfiles; SDK/module-federation packaging remains optional.

The optional [config/kubernetes-topology-network-policy.yaml](config/kubernetes-topology-network-policy.yaml) restricts the server pod's egress to cluster DNS, the Kubernetes API, OpenShift Thanos, and NetObserv Loki. Apply it after the deployment when the cluster uses NetworkPolicy enforcement. Set `KUBE_CONTEXT` explicitly when the cluster context is not the current one.

The standalone server also exposes Loki's HTTP API through the same-origin `/api/loki` prefix. For example, `/api/loki/loki/api/v1/query_range?query={service_name="netobserv-flowcollector"}&limit=100` is proxied to the in-cluster demo Loki endpoint. The ServiceAccount token is added only by the server and is never sent to the browser.

## Explore the mock cluster

The initial five-minute snapshot has ten worker nodes across three zones and 120 namespaces. Thirty-eight namespaces are empty, preview environments have one or two owners, and storefront has 54. Click **Mock data** to generate a random snapshot with independently chosen counts from 1 to 1,000 for nodes, namespaces, workload owners, pods, external peers, and flows. The data is generated in [mock-data.ts](src/mock-data.ts).

Use **Filter topology** to search nodes, namespaces, owners, pods, IP addresses, or external peer names. Each selected result adds a removable filter. You can combine one node, one namespace, one owner, and one resource filter. Matching flows satisfy all active filters on the same endpoint. The map shows matching resources and the peers they communicate with.

- **Nodes** shows every node in scope, including nodes with zero pods. Large snapshots use compact markers in the overview. Click a marker to browse its namespaces. In large snapshots, clicking also zooms in. Scroll the list or use the arrow buttons to show up to four namespaces at a time. Select a namespace to see its workload owners and pod placements.
- **Namespaces** shows individual namespaces, including empty namespaces. Select a namespace to see its owners and the namespaces they communicate with.
- **Owners** shows individual workload owners across all node placements. Use **Group by → Namespace** to put owners from each namespace together. Hover a group to see its owner count, or select an owner to see its kind, pod count, and the nodes where its pods run.
- **Resources** shows every pod and IP address in scope, including idle resources. Use **Group by** to arrange pods by namespace, by owner, or by owner within each namespace. Hover a group to see its name and pod count. IP markers remain separate from the groups. Select a flow to frame its endpoints, a pod to inspect its traffic, or an external IP to inspect the peer.
- Click a node or group to frame it in the 3D view and browse its children in the side panel. Scroll over the node or selected group to move through the list, or hover a row to highlight its 3D counterpart. In nested Resources, select an owner in the namespace list to see its pods. Use **Filter to this group** to add the corresponding namespace or owner filter.
- Hover a pod block to see its name. Click the block or select a pod in the open **Pods** list of the owner inspector to see its namespace, node, and owner. The map and flow list focus on that pod, with controls for incoming and outgoing traffic. The mock snapshot assigns each workload endpoint to one of its pods.
- **External** peers have individual markers sized by observed traffic beyond the cluster boundary. Select a peer to inspect its IP address and traffic. Public internet traffic reaches several router placements, the shipping webhook carries a trickle, and the standby recovery VPN has no observed flows. Click the **External traffic** summary to show both ingress and egress, or use **Traffic scope** to focus on one direction.
- Switch to **Drops** to find the payment partner egress with mock policy denies or **Latency** to inspect the flows with the highest TCP RTT. Click a traffic link to frame both endpoints and their connection in the 3D view. The source is amber and the destination is violet. An aggregate link starts with its top flow for the current metric. Select another flow in the inspector to frame its endpoints. Click a pod name in the flow details to focus on its traffic. **Reset camera** restores the overview while keeping the flow selected.
- **DNS** shows DNS response flows and their p95 latency. Links flag errors and `NXDOMAIN` separately, and flow details include the response code and queried name when available. The prototype uses mock observations. A live Prometheus source can use NetObserv's DNS flow counters and latency histograms with `DNSTracking` enabled. [NetObserv metrics](https://github.com/netobserv/netobserv-operator/blob/main/docs/Metrics.md#predefined-metrics)
- Click an endpoint, node, direction, or DNS response in a flow row to filter by it. Source and destination filters can be combined. Click the row background to inspect the flow in 3D.

The topology shows a subset of aggregated traffic links, including high-throughput links, links with packet drops, and leading external connections in both directions. The traffic list is paginated.

Map labels keep a fixed orientation in the scene and can pass behind closer geometry as you orbit. Dense overviews use hover labels so names remain readable. Zoom in to reveal labels with room on screen. Within a namespace, hover an owner's pod group to see its name and kind. Click an owner label or group base to inspect the owner. Pod blocks take priority when you click where a label overlaps them.

In the Nodes view with **All namespaces** selected, hovering a namespace highlights every node with pods in it. The viewer temporarily reveals the matching namespace on each of those nodes, then restores the previous pages when the pointer leaves. In the Namespaces view, hovering a namespace label or its platform shows the same tooltip.

In the Nodes overview, amber arrows beside node labels show which way you can browse their namespaces. Click an arrow or scroll over the node to change pages. The **+N namespaces** badge shows how many are outside the current page. Scroll over open space to zoom.
