# Kubernetes 3D Topology

**See how your cluster is put together. Follow traffic down to the workload.**

Kubernetes 3D Topology turns cluster inventory and network activity into an interactive 3D map. Explore nodes, namespaces, workload owners, and pods; trace connections between them; and open platform insights or flow details when you need to investigate.

Run it as a standalone page on Kubernetes or OpenShift, or use it from Headlamp. Start with generated data, then connect the data sources available in your cluster.

## See it in action

![3D cluster topology with internal and external traffic, global filters, and network flow details](docs/images/network-overview.png)

The screenshots below show the Headlamp integration, namespace drill-down, and external flow inspection. The large topology views use generated data to illustrate a busy cluster; the Headlamp view is backed by a local Kind cluster.

<details>
<summary>More screenshots</summary>

### Embedded in Headlamp

![Headlamp plugin showing a selected Kubernetes namespace and its contents](docs/images/headlamp-namespace-view.png)

### Drill into a namespace and its traffic

![Namespace-focused 3D topology with connected workloads and flow details](docs/images/namespace-flow-detail.png)

### Inspect an external connection

![External flow details including traffic rate, latency, and TLS metadata](docs/images/external-flow-detail.png)

![Alternate 3D perspective of a workload connected to an external peer](docs/images/external-flow-perspective.png)

</details>

## What you can do

- **Understand placement:** switch between node, namespace, owner, and resource scopes; group and browse their contents in 3D and in synchronized lists.
- **Follow network paths:** see internal and external connections, select a flow, and inspect its source, destination, traffic rate, drops, latency, DNS, or TLS details when available.
- **Find what matters:** search cluster resources and filter by Kubernetes fields, protocols, ports, domains, and network signals.
- **Investigate platform health:** review inventory and health, application, security, storage, scheduling, and network-policy insights, then select related resources in the topology.
- **Navigate at scale:** focus and page through large clusters, or use first-person navigation to move between nodes.

## Use the data your cluster has

The viewer discovers its available data sources and can use them independently:

| Source | What it provides |
| --- | --- |
| Kubernetes API | Nodes, namespaces, workloads, pods, services, and other cluster resources |
| Prometheus / NetObserv | CPU and memory plus network traffic, drops, latency, DNS, and TLS metrics, when configured |
| Loki | Flow logs and additional DNS, TLS, and application context, when available |
| Mock data | A generated cluster for trying the interface without a Kubernetes connection |

Prometheus and Loki are optional. The standalone deployment proxies requests from the server using its Kubernetes ServiceAccount, so cluster credentials are not sent to the browser. See [Data sources](docs/data-sources.md) for permissions and configuration details.

## Try it locally

No cluster required:

```sh
npm ci
npm run dev:mock
```

To use the current `kubectl` context instead:

```sh
npm run dev:kubernetes
```

For a Headlamp plugin demo with a local Kind cluster:

```sh
npm run headlamp:dev:kind
```

## Bring it to your cluster

### Kubernetes or OpenShift with Helm

Build and publish the standalone image, then install the chart. Replace the example image name with a registry your cluster can pull from.

```sh
npm ci
npm run build:openshift
docker build -f deploy/standalone/Dockerfile.openshift-standalone \
  -t quay.io/your-org/kubernetes-topology:0.1.0 .
docker push quay.io/your-org/kubernetes-topology:0.1.0

helm upgrade --install kubernetes-topology ./deploy/helm/kubernetes-topology \
  --namespace kubernetes-topology --create-namespace \
  --set image.repository=quay.io/your-org/kubernetes-topology \
  --set image.tag=0.1.0
```

The chart is configured for OpenShift Routes and OpenShift monitoring by default. On vanilla Kubernetes, set `route.enabled=false`, configure the Prometheus and Loki endpoints you use, and expose the Service through your Ingress or gateway. Review the chart's read-only RBAC and optional NetworkPolicy for your environment before installation.

### OpenShift Console and Headlamp

The standalone page can be exposed as an OpenShift Route, with optional Console proxy integration. The viewer is also available as a Headlamp plugin. See [Deployment](docs/deployment.md) for the OpenShift options and [Headlamp plugin development](headlamp-plugin/README.md) for the plugin workflow.

## Project docs

- [Development and local workflows](docs/development.md)
- [Deployment, Helm, and OpenShift setup](docs/deployment.md)
- [Data sources, authentication, and permissions](docs/data-sources.md)
- [Architecture](docs/architecture.md)

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev:mock` | Run with generated data |
| `npm run dev:kubernetes` | Run against the current Kubernetes context |
| `npm run build` | Type-check and build the standalone app |
| `npm test` | Run app tests |
| `npm run headlamp:build` | Build the Headlamp plugin |
