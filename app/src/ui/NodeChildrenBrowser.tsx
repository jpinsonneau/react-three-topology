import { Box, Boxes, ChevronDown, ChevronUp, Layers3, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { PagedList, pageCount, pageRange } from './paging';
import { ListControls } from './ListControls';
import type { ListSort } from '../core/list-utils';
import { formatBytes, formatCpu } from '../models/topology';

export type NodeChildMode = 'all' | 'namespaces' | 'owners' | 'resources';
type Child = { id: string; name: string; detail: ReactNode; color?: string };

export function NodeChildrenBrowser({ node, mode, children, page, pageSize, onPage, onSelect, onHover, onClose, modeControls, hasFilters, onFilterNode, onFilterRegion, onFilterZone, filtered, query, onQueryChange, sort, onSortChange }: {
  node: { id: string; name: string; zone: string; region?: string; cpuCores?: number; memoryBytes?: number; allocatableCpuCores?: number; allocatableMemoryBytes?: number; requestedCpuCores?: number; requestedMemoryBytes?: number; health?: { ready?: boolean; unschedulable?: boolean; cpuPercent?: number; memoryPercent?: number; diskPercent?: number } }; mode: NodeChildMode; children: Child[];
  page: number; pageSize: number; onPage: (page: number) => void; onSelect: (id: string) => void; onHover: (id: string, over: boolean) => void; onClose: () => void; modeControls?: ReactNode; hasFilters?: boolean; onFilterNode?: () => void; onFilterRegion?: () => void; onFilterZone?: () => void; filtered?: boolean;
  query: string; onQueryChange: (query: string) => void; sort: ListSort; onSortChange: (sort: ListSort) => void;
}) {
  const title = mode === 'owners' ? 'owners' : mode === 'resources' ? 'resources' : 'namespaces';
  const Icon = mode === 'owners' ? Boxes : mode === 'resources' ? Box : Layers3;
  const pages = pageCount(children.length, pageSize);
  const range = pageRange(children.length, page, pageSize);
  return <section className="group-browser" aria-labelledby="node-children-title">
    <div className="section-heading">
      <h2 id="node-children-title"><Icon size={16} /> Node details</h2>
      <button className="icon-button" type="button" aria-label={`Close ${title} browser`} onClick={onClose}><X size={17} /></button>
    </div>
    <dl className="details">
      <div><dt>Name</dt><dd><button className="inspector-title-button" type="button" onClick={onFilterNode} disabled={!onFilterNode || filtered}
        title={filtered ? 'Already filtered to this node' : 'Filter to this node'}>{node.name}</button></dd></div>
      <div><dt>Region</dt><dd><button className="endpoint-button" type="button" onClick={onFilterRegion}>{node.region ?? 'Unknown region'}</button></dd></div>
      <div><dt>Zone</dt><dd><button className="endpoint-button" type="button" onClick={onFilterZone}>{node.zone}</button></dd></div>
      <div><dt>Contents</dt><dd>{children.length}{(hasFilters || query.trim()) && ' (filtered)'}</dd></div>
      {node.health && <><div><dt>Status</dt><dd>{node.health.ready === false ? 'Not ready' : node.health.unschedulable ? 'Unschedulable' : 'Ready'}</dd></div>
        {(node.health.cpuPercent != null || node.cpuCores != null) && <div><dt>CPU</dt><dd>{node.health.cpuPercent != null ? `${node.health.cpuPercent.toFixed(1)}%` : 'Measured'}{node.cpuCores != null && ` · ${formatCpu(node.cpuCores)}`}</dd></div>}
        {(node.health.memoryPercent != null || node.memoryBytes != null) && <div><dt>Memory</dt><dd>{node.health.memoryPercent != null ? `${node.health.memoryPercent.toFixed(1)}%` : 'Measured'}{node.memoryBytes != null && ` · ${formatBytes(node.memoryBytes)}`}</dd></div>}
        {node.allocatableCpuCores != null && <div><dt>CPU requests</dt><dd>{formatCpu(node.requestedCpuCores)} / {formatCpu(node.allocatableCpuCores)}</dd></div>}
        {node.allocatableMemoryBytes != null && <div><dt>Memory requests</dt><dd>{formatBytes(node.requestedMemoryBytes)} / {formatBytes(node.allocatableMemoryBytes)}</dd></div>}
        {node.health.diskPercent != null && <div><dt>Disk</dt><dd>{node.health.diskPercent.toFixed(1)}%</dd></div>}</>}
    </dl>
    {modeControls}
    <ListControls query={query} onQueryChange={onQueryChange} sort={sort} onSortChange={onSortChange}
      sortOptions={[{ id: 'name', name: 'Name A–Z' }, { id: 'name-desc', name: 'Name Z–A' }, ...(mode === 'owners' ? [{ id: 'count-desc' as const, name: 'Pods high–low' }, { id: 'count-asc' as const, name: 'Pods low–high' }, { id: 'kind' as const, name: 'Kind' }] : [])]}
      placeholder={`Search ${title}`} label={`Search ${title}`} />
    {children.length ? <>
      <PagedList total={children.length} page={page} pageSize={pageSize} onPage={onPage} ariaLabel={`${title} on ${node.name}`}>
        <ul className="owner-pod-page">
        {children.map(child => <li key={child.id}><button type="button" style={{ borderLeftColor: child.color }} onClick={() => onSelect(child.id)}
        onPointerEnter={() => onHover(child.id, true)} onPointerLeave={() => onHover(child.id, false)}
        onFocus={() => onHover(child.id, true)} onBlur={() => onHover(child.id, false)}>
        <span><strong>{child.name}</strong><small>{child.detail}</small></span>
      </button></li>)}
        </ul>
      </PagedList>
      {pages > 1 && <div className="floor-pagination">
        <button type="button" className="icon-button" aria-label={`Previous ${title} page`} disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronUp size={17} /></button>
        <span aria-live="polite">{title} {range.start}–{range.end} of {children.length}</span>
        <button type="button" className="icon-button" aria-label={`Next ${title} page`} disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronDown size={17} /></button>
      </div>}
    </> : <p className="panel-empty">No {title} found on this node.</p>}
  </section>;
}
