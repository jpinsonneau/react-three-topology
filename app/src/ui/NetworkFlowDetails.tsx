import { ArrowRight, TriangleAlert, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterLabel, nodeOption, ownerOption, podOption } from '../core/filters';
import type { FilterOption } from '../core/filters';
import { compareFlows, dnsSeverity, formatBytes, formatMilliseconds, formatPacketsPerSecond, formatRate, summarizeDns, summarizeTls } from '../models/topology';
import type { FlowDirection, FlowSide, Metric, Topology, TrafficFlow } from '../models/topology';
import type { Route } from '../engine/map';

export const directionLabels: Record<FlowDirection, string> = { internal: 'Internal', ingress: 'Ingress', egress: 'Egress' };
const pageSize = 10;

function peerDetail(peer: ReturnType<Topology['endpoint']>) {
  return peer.kind === 'workload' ? `${peer.namespace} · ${peer.node.name}` : peer.category;
}

export function dnsResponseSummary({ errors, nxDomain }: ReturnType<typeof summarizeDns>) {
  return `${errors} ${errors === 1 ? 'error' : 'errors'} · ${nxDomain} NXDOMAIN`;
}

function FlowField({ option, onFilter, className = '' }: {
  option: FilterOption; onFilter: (option: FilterOption) => void; className?: string;
}) {
  const label = `Filter by ${filterLabel(option)} ${option.name}`;
  return <button type="button" className={`flow-field ${className}`} title={label} aria-label={label}
    onClick={() => onFilter(option)}>{option.name}</button>;
}

function flowMetricValue(flow: TrafficFlow, metric: Metric) {
  switch (metric) {
    case 'traffic': return formatRate(flow.mbps);
    case 'drops': return formatPacketsPerSecond(flow.drops);
    case 'latency': return flow.rttMs === null ? 'Unavailable' : formatMilliseconds(flow.rttMs);
    case 'dns': {
      const latencyMs = flow.dns?.latencyMs;
      return latencyMs == null ? 'Unavailable' : formatMilliseconds(latencyMs);
    }
    case 'tls': return flow.tls?.packetTypes[0] ?? flow.tls?.versions[0] ?? 'TLS';
  }
}

export function FlowRow({ flow, snapshot, metric, showPods, resources, active, onFilter, onInspect, onHover }: {
  flow: TrafficFlow; snapshot: Topology; metric: Metric; showPods: boolean; resources: boolean; active: boolean;
  onFilter: (option: FilterOption) => void; onInspect: (id: string) => void; onHover?: (id: string, hovered: boolean) => void;
}) {
  const { endpoint, flowDirection, podById, ownerById } = snapshot;
  function fields(side: FlowSide): { resource: FilterOption; node: FilterOption } {
    const peer = endpoint(flow[side]);
    const podId = flow[`${side}PodId`];
    const pod = (resources || showPods) && podId ? podById.get(podId) : undefined;
    const ip = flow[`${side}Ip`];
    const resource = pod ? podOption(pod) : resources || peer.kind === 'external'
      ? { kind: 'ip' as const, id: ip, name: resources ? ip : peer.name, detail: peer.name }
      : ownerOption(ownerById.get(peer.ownerId)!);
    const node = peer.kind === 'workload' ? nodeOption(peer.node) : { kind: 'node' as const, id: 'external', name: 'External', detail: '' };
    return { resource: { ...resource, side }, node: { ...node, side } };
  }
  const source = fields('source');
  const destination = fields('destination');
  const direction = flowDirection(flow);
  const dropped = metric !== 'dns' && flow.drops > 0;
  return (
    <div className="flow-row" data-selected={active || undefined}
      onMouseEnter={() => onHover?.(flow.id, true)} onMouseLeave={() => onHover?.(flow.id, false)}>
      <button className="flow-row-trigger" type="button" title="Inspect flow"
        aria-label={`Inspect flow from ${source.resource.name} to ${destination.resource.name}`}
        aria-pressed={active} onClick={() => onInspect(flow.id)} />
      <div className="flow-row-main">
        <span className="flow-route">
          <FlowField option={source.resource} onFilter={onFilter} />
          <ArrowRight size={13} aria-hidden="true" />
          <FlowField option={destination.resource} onFilter={onFilter} />
        </span>
        <span className="flow-nodes">
          <FlowField option={{ kind: 'direction', id: direction, name: directionLabels[direction], detail: '' }} onFilter={onFilter}
            className={direction === 'internal' ? 'direction-tag internal-tag' : 'direction-tag'} />
          {flow.dns && <FlowField option={{ kind: 'dns-response', id: flow.dns.responseCode, name: flow.dns.responseCode, detail: '' }}
            onFilter={onFilter} className={`dns-code dns-code-${dnsSeverity(flow.dns)}`} />}
          <FlowField option={source.node} onFilter={onFilter} /> <span aria-hidden="true">→</span> <FlowField option={destination.node} onFilter={onFilter} />
        </span>
      </div>
      <span className={metric === 'drops' && dropped ? 'flow-value issue-text' : 'flow-value'}>
        {dropped && <TriangleAlert size={13} className="issue-text" role="img" aria-label="Packet drops observed" />}
        {flowMetricValue(flow, metric)}
      </span>
    </div>
  );
}

function FlowEndpoint({ flow, snapshot, side, resources, onPod }: {
  flow: TrafficFlow; snapshot: Topology; side: 'source' | 'destination'; resources: boolean; onPod: (id: string) => void;
}) {
  const { endpoint, flowResource, podById } = snapshot;
  const peer = endpoint(flow[side]);
  const podId = flow[`${side}PodId`];
  const pod = podId ? podById.get(podId) : undefined;
  const detail = peerDetail(peer);
  const metadata = resources ? [pod?.ip ?? (peer.kind === 'external' ? peer.name : undefined), detail].filter(Boolean).join(' · ') : detail;
  return (
    <div>
      <dt>{side === 'source' ? 'Source' : 'Destination'}{pod ? ' pod' : resources ? ' IP' : ''}</dt>
      <dd>
        {pod ? <button className="endpoint-button" type="button" onClick={() => onPod(pod.id)}>{pod.name}</button> :
          resources ? flowResource(flow, side).name : peer.name}
        <small>{metadata}</small>
      </dd>
    </div>
  );
}

export function FlowDetails({ flow, snapshot, close, resources, onPod }: {
  flow: TrafficFlow; snapshot: Topology; close: () => void; resources: boolean; onPod: (id: string) => void;
}) {
  const { flowDirection, endpoint, health } = snapshot;
  const sourcePeer = endpoint(flow.source);
  const destinationPeer = endpoint(flow.destination);
  const policyDetails = health?.policies.details ?? [];
  const sourcePolicies = sourcePeer.kind === 'workload' ? policyDetails.filter(policy => policy.namespace === sourcePeer.namespace) : [];
  const destinationPolicies = destinationPeer.kind === 'workload' ? policyDetails.filter(policy => policy.namespace === destinationPeer.namespace) : [];
  const candidatePolicyBlocks = flow.drops > 0 ? [
    ...(flowDirection(flow) !== 'ingress' ? sourcePolicies.filter(policy => policy.defaultDenyEgress).map(policy => `${policy.namespace}/${policy.name} egress`) : []),
    ...(flowDirection(flow) !== 'egress' ? destinationPolicies.filter(policy => policy.defaultDenyIngress).map(policy => `${policy.namespace}/${policy.name} ingress`) : []),
  ] : [];
  return (
    <section className="inspector" aria-labelledby="flow-details-title">
      <div className="section-heading">
        <h2 id="flow-details-title">Flow details</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Direction</dt><dd>{directionLabels[flowDirection(flow)]}</dd></div>
        <FlowEndpoint flow={flow} snapshot={snapshot} side="source" resources={resources} onPod={onPod} />
        <FlowEndpoint flow={flow} snapshot={snapshot} side="destination" resources={resources} onPod={onPod} />
        <div><dt>Rate</dt><dd>{formatRate(flow.mbps)}</dd></div>
        <div><dt>Packet drops</dt><dd>{formatPacketsPerSecond(flow.drops)}{flow.cause && <small className="issue-text">{flow.cause}</small>}</dd></div>
        {flow.drops > 0 && policyDetails.length > 0 && <div><dt>Policy correlation</dt><dd>{candidatePolicyBlocks.length > 0 ? `Possible block: ${candidatePolicyBlocks.join(', ')}` : 'No matching default-deny policy identified'}<small>Correlation based on namespace policy scope; verify rule selectors.</small></dd></div>}
        {(flow.rttMs !== null || !flow.dns) && <div><dt>TCP RTT p95</dt><dd>{flow.rttMs === null ? 'Unavailable' : formatMilliseconds(flow.rttMs)}<small>{flow.rttSamples.toLocaleString()} samples</small></dd></div>}
        {flow.dns && <>
          {flow.dns.name && <div><dt>DNS name</dt><dd>{flow.dns.name}</dd></div>}
          {flow.dns.queryType && <div><dt>DNS query type</dt><dd>{flow.dns.queryType}</dd></div>}
          <div><dt>DNS response</dt><dd>{flow.dns.responseCode}</dd></div>
          <div><dt>DNS latency</dt><dd>{flow.dns.latencyMs === null ? 'Unavailable' : formatMilliseconds(flow.dns.latencyMs)}</dd></div>
        </>}
        {flow.loki && <>
          {flow.loki.protocol && <div><dt>Protocol</dt><dd>{flow.loki.protocol}</dd></div>}
          {(flow.loki.sourcePort != null || flow.loki.destinationPort != null) && <div><dt>Ports</dt><dd>{flow.loki.sourcePort ?? '—'} → {flow.loki.destinationPort ?? '—'}</dd></div>}
          {(flow.loki.bytes != null || flow.loki.packets != null) && <div><dt>Packets / bytes</dt><dd>{flow.loki.packets?.toLocaleString() ?? '—'} · {flow.loki.bytes == null ? '—' : formatBytes(flow.loki.bytes)}</dd></div>}
          {flow.loki.interfaces.length > 0 && <div><dt>Interfaces</dt><dd>{flow.loki.interfaces.join(', ')}</dd></div>}
          {flow.loki.networkNames.length > 0 && <div><dt>Networks</dt><dd>{flow.loki.networkNames.join(', ')}</dd></div>}
          {flow.loki.flags.length > 0 && <div><dt>TCP flags</dt><dd>{flow.loki.flags.join(', ')}</dd></div>}
          {flow.loki.dropCause && <div><dt>Drop cause</dt><dd>{flow.loki.dropCause}</dd></div>}
          {flow.loki.dropState && <div><dt>Drop state</dt><dd>{flow.loki.dropState}</dd></div>}
          {flow.loki.dscp != null && <div><dt>DSCP</dt><dd>{flow.loki.dscp}</dd></div>}
          {flow.loki.rttMs != null && <div><dt>Observed RTT</dt><dd>{formatMilliseconds(flow.loki.rttMs)}</dd></div>}
        </>}
        {flow.tls && <>
          {flow.tls.versions.length > 0 && <div><dt>TLS version</dt><dd>{flow.tls.versions.join(', ')}</dd></div>}
          {flow.tls.flags.length > 0 && <div><dt>TLS flags</dt><dd>{flow.tls.flags.join(', ')}</dd></div>}
          {flow.tls.groups.length > 0 && <div><dt>TLS group</dt><dd>{flow.tls.groups.join(', ')}</dd></div>}
          {flow.tls.packetTypes.length > 0 && <div><dt>TLS packet type</dt><dd>{flow.tls.packetTypes.join(', ')}</dd></div>}
        </>}
      </dl>
    </section>
  );
}

export function RouteDetails({ route, snapshot, focusedFlow, metric, close, resources, onFlow, onFilter, onHover }: {
  route: Route; snapshot: Topology; focusedFlow: TrafficFlow; metric: Metric; close: () => void; resources: boolean; onFlow: (id: string) => void;
  onFilter: (option: FilterOption) => void; onHover?: (id: string, hovered: boolean) => void;
}) {
  const [limit, setLimit] = useState(pageSize);
  const dnsSummary = metric === 'dns' ? summarizeDns(route.flows) : undefined;
  const tlsSummary = metric === 'tls' ? summarizeTls(route.flows) : undefined;
  const ranked = useMemo(() => [focusedFlow, ...route.flows.filter(flow => flow !== focusedFlow).sort(compareFlows(metric))],
    [route.flows, metric, focusedFlow]);
  return (
    <section className="inspector" aria-labelledby="route-details-title">
      <div className="section-heading">
        <h2 id="route-details-title">Aggregated flow</h2>
        <button className="icon-button" type="button" title="Close details" aria-label="Close details" onClick={close}><X size={17} /></button>
      </div>
      <dl className="details">
        <div><dt>Direction</dt><dd>{directionLabels[route.direction]}</dd></div>
        <div><dt>Source</dt><dd>{route.source.name}</dd></div>
        <div><dt>Destination</dt><dd>{route.destination.name}</dd></div>
        <div><dt>Throughput</dt><dd>{formatRate(route.mbps)} · {route.flows.length} {route.flows.length === 1 ? 'flow' : 'flows'}</dd></div>
        <div><dt>Packet drops</dt><dd>{formatPacketsPerSecond(route.drops)}</dd></div>
        {dnsSummary ? <>
          <div><dt>DNS p95 latency</dt><dd>{dnsSummary.p95Ms === null ? 'Unavailable' : formatMilliseconds(dnsSummary.p95Ms)}</dd></div>
          <div><dt>DNS responses</dt><dd>{dnsResponseSummary(dnsSummary)}</dd></div>
        </> : tlsSummary ? <>
          <div><dt>TLS flows</dt><dd>{tlsSummary.count}</dd></div>
          {tlsSummary.versions.length > 0 && <div><dt>TLS versions</dt><dd>{tlsSummary.versions.join(', ')}</dd></div>}
          {tlsSummary.packetTypes.length > 0 && <div><dt>TLS packet types</dt><dd>{tlsSummary.packetTypes.join(', ')}</dd></div>}
        </> : <div><dt>Highest flow p95</dt><dd>{route.rttMs === null ? 'Unavailable' : `${formatMilliseconds(route.rttMs)} TCP RTT`}</dd></div>}
      </dl>
      <div className="route-members">
        <h4>Flows on this link</h4>
        {ranked.slice(0, limit).map(flow => (
          <FlowRow key={flow.id} flow={flow} snapshot={snapshot} metric={metric} showPods resources={resources} active={flow === focusedFlow}
            onInspect={onFlow} onFilter={onFilter} onHover={onHover} />
        ))}
        {limit < ranked.length && (
          <button type="button" onClick={() => setLimit(value => value + pageSize)}>
            Show more on this link ({limit} of {ranked.length})
          </button>
        )}
      </div>
    </section>
  );
}
