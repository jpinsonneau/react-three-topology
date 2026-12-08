import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { filterKey, filterKindNames, filterLabel, searchOptions } from '../core/filters';
import type { FilterOption } from '../core/filters';
import type { Topology, TrafficScope } from '../models/topology';

export function TopologySearch({ snapshot, filters, onPick, onRemove, onClear, trafficScope, onTrafficScope, hasTraffic = true, compact = false }: {
  snapshot: Topology; filters: FilterOption[]; onPick: (option: FilterOption) => void;
  onRemove: (option: FilterOption) => void; onClear: () => void; trafficScope: TrafficScope; onTrafficScope: (scope: TrafficScope) => void; hasTraffic?: boolean; compact?: boolean;
}) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const options = useMemo(() => searchOptions(snapshot).map(option => ({
    option, name: option.name.toLowerCase(),
    text: `${option.name} ${option.id} ${filterKindNames[option.kind]} ${option.detail}`.toLowerCase(),
  })), [snapshot]);
  const text = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (!text) return [];
    const terms = text.split(/\s+/);
    return options.filter(option => terms.every(term => option.text.includes(term)))
      .sort((a, b) => {
        const rank = (name: string) => name === text ? 0 : name.startsWith(text) ? 1 : name.includes(text) ? 2 : 3;
        return rank(a.name) - rank(b.name);
      }).slice(0, 12).map(({ option }) => option);
  }, [options, text]);
  const expanded = open && Boolean(text);
  const activeId = expanded && results[active] ? `${listId}-${active}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  function choose(option: FilterOption) {
    onPick(option);
    setQuery('');
    setOpen(false);
    setActive(0);
  }

  return (
    <section className={`topology-search global-filter-card${compact ? ' global-filter-card-compact' : ''}`} aria-labelledby={`${inputId}-title`}
      title="Global filters affect the topology, traffic, and inventory view">
      <div className="global-filter-heading">
        <span className="global-filter-icon"><SlidersHorizontal size={17} aria-hidden="true" /></span>
        <span className="global-filter-copy"><strong id={`${inputId}-title`}>Global filters</strong></span>
        {hasTraffic && <label className="global-scope-control" htmlFor={`${inputId}-traffic-scope`}>Traffic scope
          <select id={`${inputId}-traffic-scope`} value={trafficScope} onChange={event => onTrafficScope(event.target.value as TrafficScope)}>
            <option value="all">All traffic</option>
            <option value="internal">Internal only</option>
            <option value="external">External only</option>
            <option value="ingress">Cluster ingress</option>
            <option value="egress">Cluster egress</option>
          </select>
        </label>}
      </div>
      <div className="search-field">
        <Search size={16} aria-hidden="true" />
        <input id={inputId} type="text" role="combobox" autoComplete="off" aria-autocomplete="list"
          aria-expanded={expanded} aria-controls={expanded ? listId : undefined} aria-activedescendant={activeId}
          placeholder="Search resources, protocols, ports, DNS, TLS…" value={query} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onChange={event => {
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }} onKeyDown={event => {
            if (event.key === 'Escape') {
              setOpen(false);
            } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
              event.preventDefault();
              setOpen(true);
              setActive(index => (index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            } else if (event.key === 'Enter' && expanded && results[active]) {
              event.preventDefault();
              choose(results[active]);
            }
          }} />
        {expanded && (
          <ul id={listId} className="search-results" role="listbox" aria-label="Matching resources">
            {results.map((option, index) => (
              <li key={`${option.kind}:${option.id}`} id={`${listId}-${index}`} role="option" aria-selected={active === index}
                onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
                <span><strong>{option.name}</strong><small>{option.detail}</small></span>
                <span className="search-kind">{filterKindNames[option.kind]}</span>
              </li>
            ))}
            {!results.length && <li className="search-empty" role="presentation">No matching resources.</li>}
          </ul>
        )}
      </div>
      {filters.length > 0 ? (
        <div className="topology-filters" role="group" aria-label="Active filters">
          <div className="topology-filters-heading"><span>Active filters</span><button className="clear-filters" type="button" onClick={onClear}>Clear all</button></div>
          <div className="filter-chip-list">
            {filters.map(filter => (
              <button className="filter-chip" type="button" key={filterKey(filter)}
                aria-label={`Remove ${filterLabel(filter)} filter for ${filter.name}`} onClick={() => onRemove(filter)}>
                <small>{filterLabel(filter)}</small> <span>{filter.name}</span><X size={13} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="global-filter-help">
          <p>Search and select nodes, namespaces, workload owners, pods, resources, or IP addresses.</p>
          <div className="global-filter-examples" aria-hidden="true"><span>Node</span><span>Namespace</span><span>Owner</span><span>Pod</span><span>IP</span></div>
        </div>
      )}
    </section>
  );
}
