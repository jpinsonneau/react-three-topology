# Standalone application

The maintained viewer lives here as a Vite/React app. Install dependencies from the repository root and choose a data source:

```sh
npm ci
npm run dev:mock       # browser-only mock data
npm run dev:kubernetes # active kubectl context through kubectl proxy
```

Build the static app with `npm run build`; the output is written to `app/dist/`. Kubernetes API, Prometheus, and Loki authentication options are described in [`docs/data-sources.md`](../docs/data-sources.md). OpenShift and Helm deployment instructions are in [`docs/deployment.md`](../docs/deployment.md).

The application source is divided into:

- `src/ui/` for the app shell, controls, panels, and list views.
- `src/engine/` for the Three.js scene, layouts, camera, and cable rendering.
- `src/adapters/` for live API datasource adapters and capability detection.
- `src/mock/` for generated mock snapshots.
- `src/models/` for topology/domain types, inventory, metrics, and formatters.
- `src/core/` for shared filtering and list behavior.
