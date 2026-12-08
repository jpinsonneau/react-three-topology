import type { DataSourceKind, DataSourceLoadOptions, TopologyDataSource } from '../models/data-source';
import { loadKubernetesSnapshot, loadObservedSnapshot } from './kubernetes';

export const kubernetesDataSource: TopologyDataSource = {
  id: 'kubernetes',
  load: options => loadKubernetesSnapshot(options),
};

export function observedDataSource(id: Exclude<DataSourceKind, 'mock' | 'kubernetes'>): TopologyDataSource {
  return { id, load: options => loadObservedSnapshot(id, options) };
}

export function getLiveDataSource(id: Exclude<DataSourceKind, 'mock'>): TopologyDataSource {
  return id === 'kubernetes' ? kubernetesDataSource : observedDataSource(id);
}

export type { DataSourceKind, TopologyDataSource } from '../models/data-source';
