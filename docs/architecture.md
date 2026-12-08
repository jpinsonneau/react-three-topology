# Architecture

The viewer has one topology model and two hosting surfaces. The standalone app owns loading state and can use mocks or live cluster adapters. The Headlamp plugin supplies authenticated API paths and mounts the same app inside Headlamp.

```mermaid
flowchart LR
  Mock[Mock data generator] --> Model[Topology model]
  K8s[Kubernetes API adapter] --> Model
  Prom[Prometheus and NetObserv adapter] --> Model
  Loki[Loki adapter] --> Model
  Model --> UI[React UI]
  UI --> Engine[Three.js topology engine]
  Standalone[Standalone Vite app] --> UI
  Headlamp[Headlamp plugin] --> UI
  Proxy[Server-side cluster proxy] --> K8s
  Proxy --> Prom
  Proxy --> Loki
```

## Source boundaries

- `app/src/models/` defines topology and datasource contracts, constructs derived inventory indexes, and formats network/platform measurements. It does not import UI or rendering code.
- `app/src/adapters/` owns API endpoint configuration, capability detection, payload validation, and conversion of Kubernetes/telemetry responses into topology snapshots.
- `app/src/mock/` generates snapshots through the same inventory constructor used by the live adapter.
- `app/src/core/` contains filtering and list utilities shared by UI and topology construction.
- `app/src/ui/` handles datasource controls, filters, inventory lists, flow inspection, and platform insight panels.
- `app/src/engine/` lays out topology objects, draws cables and markers, manages camera controls, and handles rendering detail levels.
- `app/server/cluster-proxy.mjs` holds service-account credentials server-side and forwards same-origin API requests to cluster services.

The `app/src/models/topology.ts` module is a compatibility barrel. New code should import from a focused model module when it only needs one domain area, or from the barrel when using the public topology model surface.
