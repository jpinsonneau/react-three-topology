# Kubernetes 3D Topology

A standalone and embeddable 3D view of Kubernetes inventory, workload health, and network traffic. The app can run on generated mock data, connect to a Kubernetes cluster, or run as a Headlamp plugin.

## Quick start

```sh
npm ci
npm run dev:mock
```

For a local cluster, see [Development](docs/development.md). Deployment options and authentication are covered in [Deployment](docs/deployment.md) and [Data sources](docs/data-sources.md).
The source boundaries are described in [Architecture](docs/architecture.md).

## Repository layout

- `app/` — standalone Vite/React application and 3D viewer.
- `headlamp-plugin/` — Headlamp route and plugin packaging.
- `deploy/helm/` — Helm chart for the standalone authenticated service.
- `deploy/openshift/` — OpenShift, Console proxy, and NetObserv manifests.
- `deploy/standalone/` — container definitions for standalone cluster deployment.
- `scripts/headlamp/` — local Headlamp plus Kind development helpers.

The app source is organized into `ui/`, `engine/`, `adapters/`, `mock/`, `models/`, and `core/` under `app/src/`. The original v1 library and its React application example have been removed; the maintained product is the standalone viewer and its Headlamp integration.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run dev:mock` | Start the app with generated data |
| `npm run dev:kubernetes` | Start the app against the current kube context via `kubectl proxy` |
| `npm run dev:kind` | Start against the `kind-kind` context |
| `npm run build` | Type-check and build the standalone app |
| `npm test` | Run app tests |
| `npm run headlamp:dev:kind` | Build the plugin, create/reuse a Kind demo cluster, and launch Headlamp |
| `npm run headlamp:build` | Build the Headlamp plugin |

Temporary `prototype:*` aliases remain available while existing local workflows migrate to the shorter command names.
