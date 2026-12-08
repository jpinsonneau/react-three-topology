export type ListSort = 'name' | 'name-desc' | 'count-desc' | 'count-asc' | 'kind' | 'node';

export type ListSortOption = { id: ListSort; name: string };

export const nameSortOptions: ListSortOption[] = [
  { id: 'name', name: 'Name A–Z' },
  { id: 'name-desc', name: 'Name Z–A' },
];

export function filterAndSort<T>(items: T[], query: string, sort: ListSort,
  getName: (item: T) => string, getSearchText: (item: T) => string,
  getSortValue?: (item: T) => { count?: number; kind?: string; node?: string }) {
  const normalized = query.trim().toLocaleLowerCase();
  const filtered = normalized ? items.filter(item => getSearchText(item).toLocaleLowerCase().includes(normalized)) : items;
  const values: (item: T) => { count?: number; kind?: string; node?: string } = getSortValue ?? (() => ({}));
  return [...filtered].sort((left, right) => {
    const a = values(left);
    const b = values(right);
    const direction = sort === 'name-desc' ? -1 : 1;
    if (sort === 'count-desc' || sort === 'count-asc') {
      const result = (b.count ?? 0) - (a.count ?? 0);
      if (result) return sort === 'count-desc' ? result : -result;
    } else if (sort === 'kind' && a.kind !== b.kind) {
      return (a.kind ?? '').localeCompare(b.kind ?? '');
    } else if (sort === 'node' && a.node !== b.node) {
      return (a.node ?? '').localeCompare(b.node ?? '');
    }
    return direction * getName(left).localeCompare(getName(right));
  });
}
