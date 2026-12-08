import { describe, expect, it } from 'vitest';
import { filterAndSort } from '../core/list-utils';

describe('local list filtering and sorting', () => {
  const items = [
    { name: 'beta', kind: 'Deployment', count: 2 },
    { name: 'alpha', kind: 'DaemonSet', count: 5 },
    { name: 'gamma', kind: 'Deployment', count: 1 },
  ];

  it('filters by searchable text and sorts by name', () => {
    expect(filterAndSort(items, 'deploy', 'name', item => item.name, item => `${item.name} ${item.kind}`)
      .map(item => item.name)).toEqual(['beta', 'gamma']);
  });

  it('supports descending count and deterministic name ties', () => {
    expect(filterAndSort(items, '', 'count-desc', item => item.name, item => item.name,
      item => ({ count: item.count })).map(item => item.name)).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('supports kind/node sorting without mutating the source list', () => {
    const source = [
      { name: 'zeta', kind: 'Deployment', node: 'worker-2', count: 1 },
      { name: 'alpha', kind: 'DaemonSet', node: 'worker-1', count: 1 },
    ];
    expect(filterAndSort(source, '', 'kind', item => item.name, item => item.name,
      item => ({ kind: item.kind, node: item.node })).map(item => item.name)).toEqual(['alpha', 'zeta']);
    expect(filterAndSort(source, '', 'node', item => item.name, item => item.name,
      item => ({ kind: item.kind, node: item.node })).map(item => item.name)).toEqual(['alpha', 'zeta']);
    expect(source.map(item => item.name)).toEqual(['zeta', 'alpha']);
  });
});
