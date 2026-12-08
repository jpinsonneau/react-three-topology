# Kubernetes topology Headlamp plugin

This package embeds the reusable 3D topology viewer as a Headlamp route at
`/network-topology` and adds a cluster sidebar entry.

The plugin uses Headlamp's authenticated same-origin Kubernetes API (`/api`),
so it does not copy or expose a bearer token. Prometheus and Loki are optional:
the host can expose their authenticated proxy paths through the globals
`__KUBERNETES_TOPOLOGY_PROMETHEUS__` and `__KUBERNETES_TOPOLOGY_LOKI__` before
loading the plugin. Without those proxies, the Kubernetes API inventory and
metrics path still works and the telemetry checkboxes correctly report the
unavailable sources.

## Development

Install dependencies from the repository root with `npm ci`, then run the local cluster workflow:

```sh
npm run headlamp:dev:kind
```

Headlamp plugin builds package the route and its shared viewer code. The
standalone Vite application remains under `app/` and continues to use
its own authenticated proxy configuration.

The script creates or reuses a Kind cluster, applies a small multi-namespace demo workload, installs Metrics
Server when available, watches this plugin, and launches Headlamp in Docker or
Podman. Open `http://localhost:4466` and select the `network-topology` route.
Use `--no-metrics` to skip the optional Metrics Server installation. The Kind
cluster is kept after Ctrl-C so it can be reused on the next run. If `kubectl`
is installed outside `PATH`, set `KUBECTL_BIN=/path/to/kubectl`. If a previous
Headlamp process is still holding the port, use `--replace` to replace the
launcher-owned container. For more details, see [Development](../docs/development.md).
