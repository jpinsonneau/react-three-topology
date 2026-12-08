import { ChevronDown, ChevronUp, Layers3, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Topology } from '../models/topology';
import { formatBytes, formatCpu } from '../models/topology';
import { PagedList, pageCount, pageRange } from './paging';
import { ListControls } from './ListControls';
import type { ListSort } from '../core/list-utils';

type NodeFloorBrowserProps = {
  node: { id: string; name: string; zone: string; region?: string; cpuCores?: number; memoryBytes?: number; allocatableCpuCores?: number; allocatableMemoryBytes?: number; requestedCpuCores?: number; requestedMemoryBytes?: number; health?: { ready?: boolean; memoryPressure?: boolean; diskPressure?: boolean; pidPressure?: boolean; unschedulable?: boolean; load1?: number; cpuPercent?: number; memoryPercent?: number; diskPercent?: number; podCount?: number } };
  floors: ReturnType<Topology['floorsForNode']>;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onNamespace: (namespace: string, nodeId?: string) => void;
  colorForNamespace: (namespace: string) => string;
  onFilterNode: () => void;
  onFilterRegion: () => void;
  onFilterZone: () => void;
  filtered: boolean;
  onHover: (namespace: string, over: boolean) => void;
  onClose: () => void;
  hasFilters?: boolean;
  modeControls?: ReactNode;
  query: string;
  onQueryChange: (query: string) => void;
  sort: ListSort;
  onSortChange: (sort: ListSort) => void;
};

export function NodeFloorBrowser({ node, floors, page, pageSize, onPage, onNamespace, colorForNamespace, onFilterNode, onFilterRegion, onFilterZone, filtered, hasFilters, onHover, onClose, modeControls, query, onQueryChange, sort, onSortChange }: NodeFloorBrowserProps) {
  const pages = pageCount(floors.length, pageSize);
  const range = pageRange(floors.length, page, pageSize);

  return (
    <section className="node-floor-browser" aria-labelledby="node-floor-title">
      <div className="section-heading">
        <h2 id="node-floor-title"><Layers3 size={16} /> Node details</h2>
        <button className="icon-button" type="button" aria-label="Close namespace browser" onClick={onClose}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Name</dt><dd><button className="inspector-title-button" type="button" onClick={onFilterNode} disabled={filtered}
          title={filtered ? 'Already filtered to this node' : 'Filter to this node'}>{node.name}</button></dd></div>
        <div><dt>Region</dt><dd><button className="endpoint-button" type="button" onClick={onFilterRegion}>{node.region ?? 'Unknown region'}</button></dd></div>
        <div><dt>Zone</dt><dd><button className="endpoint-button" type="button" onClick={onFilterZone}>{node.zone}</button></dd></div>
        <div><dt>Namespaces</dt><dd>{floors.length}{(hasFilters || query.trim()) && ' (filtered)'}</dd></div>
        {node.health && <><div><dt>Status</dt><dd>{node.health.ready === false ? 'Not ready' : node.health.unschedulable ? 'Unschedulable' : 'Ready'}</dd></div>
          {(node.health.cpuPercent != null || node.cpuCores != null) && <div><dt>CPU</dt><dd>{node.health.cpuPercent != null ? `${node.health.cpuPercent.toFixed(1)}%` : 'Measured'}{node.cpuCores != null && ` · ${formatCpu(node.cpuCores)}`}</dd></div>}
          {(node.health.memoryPercent != null || node.memoryBytes != null) && <div><dt>Memory</dt><dd>{node.health.memoryPercent != null ? `${node.health.memoryPercent.toFixed(1)}%` : 'Measured'}{node.memoryBytes != null && ` · ${formatBytes(node.memoryBytes)}`}</dd></div>}
          {node.allocatableCpuCores != null && <div><dt>CPU requests</dt><dd>{formatCpu(node.requestedCpuCores)} / {formatCpu(node.allocatableCpuCores)}</dd></div>}
          {node.allocatableMemoryBytes != null && <div><dt>Memory requests</dt><dd>{formatBytes(node.requestedMemoryBytes)} / {formatBytes(node.allocatableMemoryBytes)}</dd></div>}
          {node.health.diskPercent != null && <div><dt>Disk</dt><dd>{node.health.diskPercent.toFixed(1)}%</dd></div>}</>}
      </dl>
      {modeControls}
      <ListControls query={query} onQueryChange={onQueryChange} sort={sort} onSortChange={onSortChange}
        sortOptions={[{ id: 'name', name: 'Name A–Z' }, { id: 'name-desc', name: 'Name Z–A' }, { id: 'count-desc', name: 'Pods high–low' }, { id: 'count-asc', name: 'Pods low–high' }]}
        placeholder="Search namespaces" label="Search namespaces" />
      {pages === 1 && floors.length === 0 ? <p className="panel-empty">No namespaces have pods on this node.</p> : (
        <>
          {pages > 1 && <p className="floor-scroll-hint" id="floor-scroll-hint">Scroll the list to change which namespaces appear on the map.</p>}
          <PagedList total={floors.length} page={page} pageSize={pageSize} onPage={onPage} className="floor-page-list"
            ariaLabel={`Namespace list for ${node.name}`}>
            {Array.from({ length: pages }, (_, index) => {
              const start = index * pageSize;
              return (
                <ol className="floor-page" key={index} start={start + 1}>
                  {floors.slice(start, start + pageSize).map((floor, offset) => (
                    <li key={floor.namespace}>
                      <button type="button" style={{ borderLeftColor: colorForNamespace(floor.namespace) }} onClick={() => onNamespace(floor.namespace, node.id)}
                        onPointerEnter={() => onHover(floor.namespace, true)} onPointerLeave={() => onHover(floor.namespace, false)}
                        onFocus={() => onHover(floor.namespace, true)} onBlur={() => onHover(floor.namespace, false)}>
                        <span className="floor-number">{start + offset + 1}</span>
                        <span>{floor.namespace}</span>
                        <small>{floor.pods} {floor.pods === 1 ? 'pod' : 'pods'}</small>
                      </button>
                    </li>
                  ))}
                </ol>
              );
            })}
          </PagedList>
          <div className="floor-pagination">
            <button type="button" className="icon-button" title="Previous namespace page" aria-label="Previous namespace page"
              disabled={page === 0} onClick={() => onPage(page - 1)}><ChevronUp size={17} /></button>
            <span aria-live="polite">Namespaces {range.start}–{range.end} of {floors.length}</span>
            <button type="button" className="icon-button" title="Next namespace page" aria-label="Next namespace page"
              disabled={page >= pages - 1} onClick={() => onPage(page + 1)}><ChevronDown size={17} /></button>
          </div>
        </>
      )}
    </section>
  );
}
