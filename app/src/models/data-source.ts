import type { Topology } from './topology';

export type DataSourceKind = 'mock' | 'kubernetes' | 'prometheus' | 'loki' | 'combined';
export type SourceSettings = { kubernetes: boolean; prometheus: boolean; loki: boolean };
export type QueryProgress = {
  id: string;
  source: 'kubernetes' | 'prometheus' | 'loki';
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
};
export type KubernetesCapabilities = {
  kubernetesApi: boolean;
  kubernetesVersion?: string;
  metricsApi: boolean;
  metricsApiVersion?: string;
  resources: Set<string>;
  prometheusApi: boolean;
  prometheusMetrics: Set<string>;
  netobserv: boolean;
  lokiApi?: boolean;
};
export type TopologyLoadResult = { snapshot: Topology; capabilities: KubernetesCapabilities };
export type DataSourceLoadOptions = {
  prometheus?: boolean;
  loki?: boolean;
  onQueryProgress?: (query: QueryProgress) => void;
};

/** Common loading contract for live cluster and telemetry-only adapters. */
export interface TopologyDataSource {
  readonly id: Exclude<DataSourceKind, 'mock'>;
  load(options?: DataSourceLoadOptions): Promise<TopologyLoadResult>;
}
