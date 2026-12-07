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

From this directory:

```sh
npm install
npm run start
```

Headlamp plugin builds package the route and its shared viewer code. The
standalone Vite application remains under `prototype/` and continues to use
its own authenticated proxy configuration.
