# Development

## Install and run mocks

From the repository root:

```sh
npm ci
npm run dev:mock
```

Vite prints the local URL. Mock data is generated in the browser; no API server or cluster credentials are needed. Use the **Mock data** control to generate a new random cluster.

## Connect to a cluster

To use the active `kubectl` context:

```sh
npm run dev:kubernetes
```

This starts `kubectl proxy` and Vite on local ports. The selected kube context supplies authentication. The account needs read access to nodes, namespaces, pods, workload controllers, and the optional resources shown in platform insights.

For Kind, create or select a cluster whose context is `kind-kind`, then run:

```sh
npm run dev:kind
```

The separate Headlamp demo workflow creates or reuses `kind-topology` and launches Headlamp with the plugin:

```sh
npm run headlamp:dev:kind
```

See [Headlamp plugin development](../headlamp-plugin/README.md) for flags and troubleshooting.

## Prometheus and NetObserv

The local Vite proxy can forward Prometheus requests through the Kubernetes API service proxy. Set the target service first, then start the Kubernetes dev script:

```sh
PROMETHEUS_NAMESPACE=openshift-monitoring \
PROMETHEUS_SERVICE=prometheus-k8s \
PROMETHEUS_PORT=9091 \
PROMETHEUS_SCHEME=https \
npm run dev:kubernetes
```

The app detects API capabilities and available metrics. NetObserv metrics require a configured FlowCollector and enabled metric features. Missing optional sources are reported as unavailable; they are not filled with mock data.

## Build and tests

```sh
npm run build
npm test
npm run test:paging
npm run headlamp:build
```

The app build type-checks TypeScript before producing `app/dist/`. To run only the app test command directly, use `npm run test:ui -w kubernetes-topology-app`.
