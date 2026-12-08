import { ArrowLeft, ChevronRight, Layers3, X } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import type { Ref } from 'react';
import type { SiteGroup } from '../engine/site-groups';
import { ListControls } from './ListControls';
import type { ListSort } from '../core/list-utils';

type GroupMember = { id: string; name: string; detail: string; color?: string };

export function GroupBrowser({ group, parent, members, selectedMemberId, filtered, hasFilters, listRef, onSelect, onHover, onBack, onFilter, onClose, query, onQueryChange, sort, onSortChange }: {
  group: SiteGroup; parent?: SiteGroup; members: GroupMember[]; selectedMemberId?: string; filtered: boolean;
  hasFilters?: boolean;
  listRef: Ref<HTMLUListElement>; onHover: (id: string, over: boolean) => void;
  onSelect: (id: string) => void; onBack: (id: string) => void; onFilter: () => void; onClose: () => void;
  query: string; onQueryChange: (query: string) => void; sort: ListSort; onSortChange: (sort: ListSort) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const title = heading.current;
    title?.focus({ preventScroll: true });
    if (title && title.getBoundingClientRect().bottom > window.innerHeight) title.closest('section')?.scrollIntoView({ block: 'start' });
  }, []);

  const member = group.containsOwners ? 'workload owner' : group.countUnit;
  return (
    <section className="group-browser" aria-labelledby="group-browser-title">
      {parent && <button className="group-back" type="button" onClick={() => onBack(parent.id)}>
        <ArrowLeft size={14} aria-hidden="true" /> <span>Back to {parent.name}</span>
      </button>}
      <div className="section-heading">
        <h2 id="group-browser-title" ref={heading} tabIndex={-1}><Layers3 size={16} aria-hidden="true" /> Group details</h2>
        <button className="icon-button" type="button" aria-label="Close group browser" onClick={onClose}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Name</dt><dd><button className="inspector-title-button" type="button" onClick={onFilter}
          disabled={filtered} title={filtered ? `Already filtered to this ${member}` : `Filter to this ${member}`}>{group.name}</button></dd></div>
        {group.kind && <div><dt>Kind</dt><dd>{group.kind}</dd></div>}
        <div><dt>Contents</dt><dd>{members.length} {member}{members.length === 1 ? '' : 's'}{(hasFilters || query.trim()) && ' (filtered)'}</dd></div>
      </dl>
      <ListControls query={query} onQueryChange={onQueryChange} sort={sort} onSortChange={onSortChange}
        sortOptions={[{ id: 'name', name: 'Name A–Z' }, { id: 'name-desc', name: 'Name Z–A' }, ...(group.containsOwners ? [{ id: 'count-desc' as const, name: 'Pods high–low' }, { id: 'count-asc' as const, name: 'Pods low–high' }, { id: 'kind' as const, name: 'Kind' }] : [])]}
        placeholder={`Search ${member}s`} label={`Search ${member}s`} />
      <ul className="group-members" ref={listRef} aria-label={member === 'pod' ? 'Pods in group' : 'Workload owners in group'}>
        {members.map(({ id, name, detail, color }) => (
          <li key={id}>
            <button type="button" style={{ borderLeftColor: color }} aria-pressed={selectedMemberId === undefined ? undefined : selectedMemberId === id} onClick={() => onSelect(id)}
              onPointerEnter={() => onHover(id, true)} onPointerLeave={() => onHover(id, false)}
              onFocus={() => onHover(id, true)} onBlur={() => onHover(id, false)}>
              <span><strong>{name}</strong><small>{detail}</small></span>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
