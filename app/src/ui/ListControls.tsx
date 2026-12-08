import type { ListSort, ListSortOption } from '../core/list-utils';

export function ListControls({ query, onQueryChange, sort, onSortChange, sortOptions, placeholder, label = 'Search contents' }: {
  query: string; onQueryChange: (query: string) => void; sort: ListSort; onSortChange: (sort: ListSort) => void;
  sortOptions: ListSortOption[]; placeholder: string; label?: string;
}) {
  return <div className="list-controls">
    <label className="list-search"><span className="sr-only">{label}</span>
      <input type="search" value={query} onChange={event => onQueryChange(event.target.value)} placeholder={placeholder} aria-label={label} />
    </label>
    <label className="list-sort"><span className="sr-only">Sort contents</span>
      <select value={sort} onChange={event => onSortChange(event.target.value as ListSort)} aria-label="Sort contents">
        {sortOptions.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </label>
  </div>;
}
