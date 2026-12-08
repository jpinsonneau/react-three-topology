import { Check, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DataSourceKind, KubernetesCapabilities, QueryProgress, SourceSettings } from '../models/data-source';

export function dataSourceLabel(source: DataSourceKind) {
  return source === 'kubernetes' ? 'Kubernetes' : source === 'prometheus' ? 'Prometheus' : source === 'loki' ? 'Loki' : source === 'combined' ? 'Prom + Loki' : 'Mock data';
}

export function initialQueryProgress(settings: SourceSettings, mode: DataSourceKind = 'kubernetes'): QueryProgress[] {
  if (mode === 'prometheus') return [{ id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'pending' }];
  if (mode === 'loki') return [{ id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'pending' }];
  if (mode === 'combined') return [
    { id: 'prometheus-telemetry', source: 'prometheus', label: 'Query Prometheus / NetObserv metrics', status: 'pending' },
    { id: 'loki-telemetry', source: 'loki', label: 'Query Loki / NetObserv records', status: 'pending' },
  ];
  return [
    { id: 'kubernetes-discovery', source: 'kubernetes', label: 'Discover Kubernetes and metrics APIs', status: 'pending' },
    { id: 'kubernetes-inventory', source: 'kubernetes', label: 'Load nodes, namespaces, pods and owners', status: 'pending' },
    { id: 'kubernetes-usage', source: 'kubernetes', label: 'Load CPU and memory usage', status: 'pending' },
    ...(settings.prometheus ? [{ id: 'prometheus-telemetry', source: 'prometheus' as const, label: 'Query Prometheus / NetObserv metrics', status: 'pending' as const }] : []),
    ...(settings.loki ? [{ id: 'loki-telemetry', source: 'loki' as const, label: 'Query Loki / NetObserv records', status: 'pending' as const }] : []),
  ];
}

export function DataSourceState({ error, queries, onRetry }: { error?: string; queries: QueryProgress[]; onRetry: () => void }) {
  if (!error) return <main className="data-source-state" aria-live="polite"><QueryLoadingOverlay queries={queries} /></main>;
  return <main className="data-source-state" aria-live="polite">
    <section className="data-source-state-card" role="alert">
      <RefreshCw size={22} aria-hidden="true" />
      <h1>Unable to load Kubernetes data</h1>
      <p>{error}</p>
      <button type="button" onClick={onRetry}>Retry</button>
    </section>
  </main>;
}

export function QueryLoadingOverlay({ queries }: { queries: QueryProgress[] }) {
  const completed = queries.filter(query => query.status === 'done').length;
  const total = queries.length;
  const pending = queries.find(query => query.status === 'running') ?? queries.find(query => query.status === 'pending');
  return <div className="query-loading-overlay" role="status" aria-live="polite">
    <section className="query-loading-card">
      <div className="query-loading-heading"><RefreshCw className="data-source-spinner" size={18} /><div><strong>Loading cluster data</strong><small>{completed} of {total || 1} query groups complete</small></div></div>
      <div className="query-progress-track"><span style={{ width: `${total ? (completed / total) * 100 : 8}%` }} /></div>
      <ul className="query-progress-list">{queries.map(query => <li key={query.id} data-status={query.status}>
        <span className="query-progress-icon">{query.status === 'done' ? <Check size={13} /> : query.status === 'running' ? <RefreshCw className="data-source-spinner" size={12} /> : query.status === 'error' ? '!' : '·'}</span>
        <span>{query.label}</span><small>{query.status}</small>
      </li>)}</ul>
      <p>{pending ? `${pending.label}…` : 'Finalizing topology…'}</p>
    </section>
  </div>;
}

const sourceQueries = {
  kubernetes: [
    'GET /version, /api/v1, /apis (capability discovery)',
    'GET /api/v1/nodes, /api/v1/namespaces, /api/v1/pods',
    'GET /apis/apps/v1/{deployments,daemonsets,statefulsets,replicasets}',
    'GET /apis/batch/v1/{jobs,cronjobs}',
    'GET /apis/metrics.k8s.io/{version}/{nodes,pods} (when available)',
    'GET /api/v1/services, /apis/discovery.k8s.io/v1/endpointslices',
    'GET /api/v1/persistentvolumeclaims, /api/v1/events',
    'GET /apis/route.openshift.io/v1/routes (when available)',
    'GET /apis/networking.k8s.io/v1/networkpolicies',
    'GET /apis/policy/v1/poddisruptionbudgets',
    'GET /apis/autoscaling/v2/horizontalpodautoscalers',
    'GET /api/v1/serviceaccounts, /apis/rbac.authorization.k8s.io/v1/{rolebindings,clusterrolebindings}',
    'GET /apis/security.openshift.io/v1/securitycontextconstraints (when available)',
  ],
  prometheus: [
    'GET /api/v1/label/__name__/values (capability discovery)',
    'GET /api/v1/query (container and node CPU/memory usage)',
    'GET /api/v1/query (pod restarts and OOM events)',
    'GET /api/v1/query (node load, filesystem and pressure signals)',
    'GET /api/v1/query (CoreDNS request/error rates)',
    'GET /api/v1/query (Kubernetes API request rate, errors and p95 latency)',
    'GET /api/v1/query (NetObserv traffic, drops, RTT, DNS and external metrics)',
  ],
  loki: [
    'GET /loki/api/v1/query_range?query={service_name="netobserv-flowcollector"}',
    'Used to enrich flows with TLS, DNS names, external IPs, and packet metadata',
  ],
} as const;

export function DataSourceSettings({ open, onClose, dataSource, sourceSettings, kubernetesAvailable, capabilities, onApply }: {
  open: boolean;
  onClose: () => void;
  dataSource: DataSourceKind;
  sourceSettings: SourceSettings;
  kubernetesAvailable: boolean;
  capabilities?: KubernetesCapabilities;
  onApply: (dataSource: DataSourceKind, sourceSettings: SourceSettings) => void;
}) {
  const [draftDataSource, setDraftDataSource] = useState<DataSourceKind>(dataSource === 'mock' ? 'mock' : 'kubernetes');
  const [draftSourceSettings, setDraftSourceSettings] = useState(sourceSettings);
  useEffect(() => {
    if (open) {
      setDraftDataSource(dataSource === 'mock' ? 'mock' : 'kubernetes');
      setDraftSourceSettings(sourceSettings);
    }
  }, [open, dataSource, sourceSettings]);
  const closeAndApply = () => { onApply(draftDataSource, draftSourceSettings); onClose(); };
  const setSource = (key: keyof SourceSettings, enabled: boolean) => setDraftSourceSettings({ ...draftSourceSettings, [key]: enabled });
  const modeAvailable = (mode: DataSourceKind) => mode === 'mock' || (mode === 'kubernetes' && kubernetesAvailable);
  if (!open) return null;
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) closeAndApply(); }}>
    <section className="data-source-modal" role="dialog" aria-modal="true" aria-labelledby="data-source-title">
      <header className="data-source-modal-header"><div><h2 id="data-source-title">Data sources</h2><p>Choose where inventory and telemetry are read from.</p></div><button type="button" className="icon-button" aria-label="Close data source settings" onClick={closeAndApply}><X size={17} /></button></header>
      <div className="data-source-options">
        {(['kubernetes', 'mock'] as DataSourceKind[]).map(mode => <label key={mode} className={`data-source-option${draftDataSource === mode ? ' selected' : ''}${!modeAvailable(mode) ? ' disabled' : ''}`}>
          <input type="radio" name="topology-data-source" checked={draftDataSource === mode} disabled={!modeAvailable(mode)} onChange={() => setDraftDataSource(mode)} />
          <span><strong>{mode === 'kubernetes' ? 'Kubernetes cluster' : 'Mock data'}</strong><small>{mode === 'kubernetes' ? (kubernetesAvailable ? 'Use the cluster and selected telemetry sources below' : 'Not included in this build') : 'Generated locally in the browser'}</small></span>
        </label>)}
      </div>
      <h3 className="data-source-section-title">Cluster telemetry sources</h3>
      <div className="source-toggles">
        {(Object.keys(sourceQueries) as Array<keyof typeof sourceQueries>).map(source => {
          const sourceName = source === 'kubernetes' ? 'Kubernetes API' : source === 'prometheus' ? 'Prometheus / NetObserv' : 'Loki / NetObserv records';
          const available = source === 'kubernetes' ? kubernetesAvailable : source === 'prometheus' ? Boolean(capabilities?.prometheusApi) : Boolean(capabilities?.lokiApi ?? capabilities?.netobserv);
          const description = source === 'kubernetes' ? 'Inventory, owners, placements, CPU and memory' : source === 'prometheus'
            ? (available ? 'Traffic, drops, RTT, DNS and external metrics' : 'Unavailable or not detected yet')
            : (available ? 'TLS, DNS names, IPs and packet metadata' : 'Available when NetObserv is detected');
          return <div className="source-toggle-group" key={source}>
            <label className={`source-toggle${!available ? ' disabled' : ''}`}><input type="checkbox" checked={draftSourceSettings[source]} disabled={!available} onChange={event => setSource(source, event.target.checked)} /><span><strong>{sourceName}</strong><small>{description}</small></span></label>
            <details className="source-query-details" open><summary><span>Queries</span><small>{draftSourceSettings[source] ? 'enabled' : 'disabled'}</small></summary><ul>{sourceQueries[source].map(query => <li key={query}>{query}</li>)}</ul></details>
          </div>;
        })}
      </div>
      <footer className="data-source-modal-footer"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={closeAndApply}>Apply and reload</button></footer>
    </section>
  </div>;
}
