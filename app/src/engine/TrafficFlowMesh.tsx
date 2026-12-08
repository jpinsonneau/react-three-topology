import { Line as DreiLine } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { LineCurve3, Quaternion, Vector3 } from 'three';
import { useMemo, useRef } from 'react';
import { dnsSeverity, formatMilliseconds, formatPacketsPerSecond, formatRate } from '../models/topology';
import type { Metric } from '../models/topology';
import { SceneLabel } from './SceneLabel';
import { categoricalColor, namespacePalette } from '../models/palettes';
import { flowCurve, internalCableLabelPlacements, internalCablePoints } from './cable-routing';
import type { Position, Route } from './map';

type RouteHover = (id: string, hovered: boolean) => void;

function CableSegment({ from, to, radius, color, opacity }: { from: Vector3; to: Vector3; radius: number; color: string; opacity: number }) {
  const { midpoint, length, rotation } = useMemo(() => {
    const direction = to.clone().sub(from);
    return {
      midpoint: from.clone().add(to).multiplyScalar(0.5),
      length: direction.length(),
      rotation: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction.normalize()),
    };
  }, [from, to]);
  return <mesh position={midpoint} quaternion={rotation}>
    <cylinderGeometry args={[radius, radius, Math.max(length, 0.01), 8]} />
    <meshBasicMaterial color={color} transparent opacity={opacity} />
  </mesh>;
}

function InternalCable({ points, radius, color, opacity }: { points: Vector3[]; radius: number; color: string; opacity: number }) {
  return <group>
    {points.slice(1).map((point, index) => {
      return <CableSegment key={`segment-${index}`} from={points[index]} to={point}
        radius={radius} color={color} opacity={opacity} />;
    })}
    {points.slice(1, -1).map((point, index) => <mesh key={`elbow-${index}`} position={point}>
      <sphereGeometry args={[radius * 1.3, 8, 6]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} />
    </mesh>)}
  </group>;
}

export function FlowMesh({ flow, metric, running, highlighted, subdued, lane, detailLevel,
  hovered, listHovered, bidirectional, reverseRoute, sharedSource, sharedDestination, directSource, directDestination, onHover, onSelect }: {
  flow: Route; metric: Metric; running: boolean;
  highlighted: boolean; subdued: boolean; lane: number; detailLevel: 0 | 1 | 2; hovered: boolean; listHovered: boolean; bidirectional: boolean; reverseRoute?: Route; sharedSource: boolean; sharedDestination: boolean; directSource: boolean; directDestination: boolean; onHover: RouteHover; onSelect: () => void;
}) {
  const internal = !flow.source.external && !flow.destination.external;
  const endpoints = useMemo(() => ({
    start: new Vector3(...flow.source.position).add(new Vector3(0, flow.source.isPod ? 0.03 : 0.35, 0)),
    end: new Vector3(...flow.destination.position).add(new Vector3(0, flow.destination.isPod ? 0.03 : 0.35, 0)),
  }), [flow]);
  const curve = useMemo(() => detailLevel >= 2 ? flowCurve(flow, lane, sharedSource, sharedDestination, directSource, directDestination) : new LineCurve3(endpoints.start, endpoints.end), [detailLevel, endpoints, flow, lane, sharedSource, sharedDestination, directSource, directDestination]);
  const internalPoints = useMemo(() => {
    if (!internal || detailLevel < 1) return [];
    return internalCablePoints(endpoints.start, endpoints.end, lane, sharedSource, sharedDestination, directSource, directDestination,
      flow.source.rearZ, flow.destination.rearZ, flow.source.sideLeft, flow.source.sideRight, flow.destination.sideLeft, flow.destination.sideRight,
      undefined, flow.source.groundRear, flow.destination.groundRear);
  }, [detailLevel, endpoints, internal, lane, sharedSource, sharedDestination, directSource, directDestination]);
  const internalLabelPlacements = useMemo(() => detailLevel >= 2 ? internalCableLabelPlacements(internalPoints, lane) : [], [detailLevel, internalPoints, lane]);
  const arrow = useMemo(() => ({
    position: curve.getPointAt(1),
    rotation: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), curve.getTangentAt(1)),
  }), [curve]);
  const reverseArrow = useMemo(() => ({
    position: curve.getPointAt(0),
    rotation: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), curve.getTangentAt(0).multiplyScalar(-1)),
  }), [curve]);
  const beads = useRef<Group>(null);
  const phase = useRef(0.08);
  const dns = metric === 'dns' ? dnsSeverity(flow.dns) : 0;
  const cablePaletteColor = categoricalColor(flow.id, namespacePalette);
  // Cable geometry and base color are independent of the selected metric.
  // Metric tabs change labels and bubble indicators, while topology coloring
  // continues to communicate only internal versus external traffic.
  const color = flow.direction !== 'internal' ? '#f3c278' : cablePaletteColor;
  const trafficRadius = 0.021 + Math.log10(1 + flow.mbps) * 0.027;
  const radius = trafficRadius;
  const active = hovered || listHovered || highlighted;
  const opacity = active ? 0.78 : subdued ? 0.19 : 0.62;
  const trafficBeadCount = Math.min(8, Math.max(2, 2 + Math.ceil(Math.log10(1 + Math.max(0, flow.mbps)) * 2)));
  // The traffic layer is always present; metric tabs alter its speed and
  // color semantics instead of replacing it with a different animation.
  const beadCount = detailLevel >= 2 && !subdued ? trafficBeadCount : 0;
  // Drops are packets/s while traffic is Mb/s. Estimate packets from the
  // traffic rate to turn the two signals into a visible red/white ratio.
  const estimatedPackets = Math.max(1, flow.mbps * 1e6 / (8 * 1200));
  const dropRatio = Math.min(1, flow.drops / (flow.drops + estimatedPackets));
  const redBeads = flow.drops > 0 ? Math.max(1, Math.ceil(beadCount * dropRatio)) : 0;
  const latencySpeed = flow.rttMs == null ? 0.8 : 1 / (1 + Math.min(8, flow.rttMs / 80));
  const dnsSpeed = flow.dns?.latencyMs == null ? 0.8 : 1 / (1 + Math.min(8, flow.dns.latencyMs / 80));
  const speed = (0.19 + Math.log10(1 + flow.mbps) * 0.025) *
    (metric === 'latency' ? latencySpeed : metric === 'dns' ? dnsSpeed : metric === 'tls' && flow.tls?.packetTypes.includes('Handshake') ? 0.72 : 1);
  const tlsHandshake = Boolean(flow.tls?.packetTypes.some(type => /hello|handshake/i.test(type)));
  const secondaryColor = dns === 3 ? '#ff625f' : flow.drops > 0 ? '#ff625f' : tlsHandshake ? '#c3b8ff' :
    flow.rttMs != null && flow.rttMs >= 50 ? '#b7a5ff' : '#d6fcff';
  const beadColors = Array.from({ length: beadCount }, (_, index) => {
    if (metric === 'drops') return index < redBeads ? '#ff625f' : '#f4fbff';
    if (metric === 'dns') return dns === 3 ? '#ff625f' : dns === 2 ? '#f3c278' : '#d6fcff';
    if (metric === 'tls') return tlsHandshake ? '#f3c278' : '#d6fcff';
    if (metric === 'latency') return flow.rttMs != null && flow.rttMs >= 50 ? '#b7a5ff' : '#d6fcff';
    return secondaryColor;
  });
  const beadOpacity = metric === 'traffic' ? 0.86 : 0.92;
  const beadRadius = Math.max(0.062, radius * 1.1);
  const metricLabel = metric === 'traffic'
    ? flow.mbps > 0 ? formatRate(flow.mbps) : undefined
    : metric === 'drops'
      ? flow.drops > 0 ? formatPacketsPerSecond(flow.drops) : undefined
      : metric === 'latency'
        ? flow.rttMs === null ? undefined : `${formatMilliseconds(flow.rttMs)} RTT`
        : metric === 'tls'
          ? flow.tls ? `TLS ${flow.tls.packetTypes[0] ?? flow.tls.versions[0] ?? 'observed'}` : undefined
          : flow.dns
          ? `${flow.dns.responseCode !== 'UNKNOWN' ? flow.dns.responseCode : 'DNS'}${flow.dns.latencyMs == null ? '' : ` · ${formatMilliseconds(flow.dns.latencyMs)}`}`
          : undefined;
  const metricDetails = [
    `${flow.source.name} → ${flow.destination.name}`,
    ...(flow.mbps > 0 ? [`${formatRate(flow.mbps)} traffic`] : []),
    ...(flow.drops > 0 ? [formatPacketsPerSecond(flow.drops)] : []),
    ...(flow.rttMs !== null ? [`${formatMilliseconds(flow.rttMs)} TCP RTT`] : []),
    ...(flow.dns ? [`DNS ${flow.dns.responseCode !== 'UNKNOWN' ? flow.dns.responseCode : 'observation'}${flow.dns.latencyMs == null ? '' : ` · ${formatMilliseconds(flow.dns.latencyMs)}`}`] : []),
    ...(flow.dns?.name ? [`DNS name: ${flow.dns.name}${flow.dns.queryType ? ` · ${flow.dns.queryType}` : ''}`] : []),
    ...(flow.loki?.protocol ? [`${flow.loki.protocol}${flow.loki.sourcePort == null && flow.loki.destinationPort == null ? '' : ` ${flow.loki.sourcePort ?? '—'} → ${flow.loki.destinationPort ?? '—'}`}`] : []),
    ...(flow.loki?.bytes != null || flow.loki?.packets != null ? [`${flow.loki.packets?.toLocaleString() ?? '—'} packets · ${flow.loki.bytes?.toLocaleString() ?? '—'} bytes`] : []),
    ...(flow.loki?.interfaces.length ? [`Interfaces: ${flow.loki.interfaces.join(', ')}`] : []),
    ...(flow.loki?.flags.length ? [`Flags: ${flow.loki.flags.join(', ')}`] : []),
    ...(flow.loki?.dropCause ? [`Drop cause: ${flow.loki.dropCause}`] : []),
    ...(flow.tls?.versions.length ? [`TLS version: ${flow.tls.versions.join(', ')}`] : []),
    ...(flow.tls?.flags.length ? [`TLS flags: ${flow.tls.flags.join(', ')}`] : []),
    ...(flow.tls?.groups.length ? [`TLS group: ${flow.tls.groups.join(', ')}`] : []),
    ...(flow.tls?.packetTypes.length ? [`TLS packet: ${flow.tls.packetTypes.join(', ')}`] : []),
    ...(bidirectional && reverseRoute ? [`Reverse: ${metric === 'traffic' ? reverseRoute.mbps > 0 ? formatRate(reverseRoute.mbps) : undefined : metric === 'drops' ? reverseRoute.drops > 0 ? formatPacketsPerSecond(reverseRoute.drops) : undefined : reverseRoute.rttMs === null ? undefined : formatMilliseconds(reverseRoute.rttMs)}`, `Combined traffic: ${formatRate(flow.mbps + reverseRoute.mbps)}`].filter(Boolean) : []),
  ];

  useFrame((_, delta) => {
    if (beadCount === 0) return;
    if (running) phase.current = (phase.current + Math.min(delta, 0.05) * speed) % 1;
    beads.current?.children.forEach((bead, index) => {
      curve.getPointAt((phase.current + index / beadCount) % 1, bead.position);
    });
  });

  // At the farthest LOD there is not enough screen space for a useful cable
  // representation. Omitting it avoids misleading diagonal shortcuts between
  // endpoints; the route reappears as soon as the camera comes closer.
  if (detailLevel === 0) return null;

  return (
    <group onClick={event => { event.stopPropagation(); if (event.delta <= 4) onSelect(); }}
      onPointerOver={event => { event.stopPropagation(); onHover(flow.id, true); }}
      onPointerOut={() => onHover(flow.id, false)}>
      {detailLevel < 2 ? <DreiLine points={internal ? internalPoints : [endpoints.start, endpoints.end]} color={color} lineWidth={detailLevel === 1 || active ? 1.8 : 1} transparent opacity={opacity} depthWrite={false} /> : internal ? <InternalCable points={internalPoints} radius={active ? radius * 1.32 : radius} color={color} opacity={opacity} /> :
        <mesh>
          <tubeGeometry args={[curve, detailLevel === 1 ? 8 : 40, active ? radius * 1.32 : radius, detailLevel === 1 ? 5 : 7, false]} />
          <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
        </mesh>}
      {detailLevel >= 1 && <mesh visible={false} userData={{ pickPriority: -2 }}>
        <tubeGeometry args={[curve, detailLevel === 1 ? 8 : 40, 0.24, detailLevel === 1 ? 5 : 7, false]} />
      </mesh>}
      {detailLevel >= 1 && !subdued && (
        <mesh position={arrow.position} quaternion={arrow.rotation}>
          <coneGeometry args={[Math.max(0.13, radius * 1.8), 0.39, 6]} />
          <meshBasicMaterial color={color} />
        </mesh>
      )}
      {detailLevel >= 1 && bidirectional && !subdued && (
        <mesh position={reverseArrow.position} quaternion={reverseArrow.rotation}>
          <coneGeometry args={[Math.max(0.13, radius * 1.8), 0.39, 6]} />
          <meshBasicMaterial color={color} />
        </mesh>
      )}
      {detailLevel >= 2 && metricLabel && (internal ? internalLabelPlacements.map((placement, index) => <SceneLabel key={`internal-label-${index}`} position={placement.position}
        name={`${bidirectional ? '↔ ' : ''}${metricLabel}`} color={color} scale={0.5} visible={!subdued} hovered={active}
        screenSpace heading={placement.heading} verticalAligned replaceOnHover details={metricDetails} userData={{ pickPriority: -3 }} />) :
        <SceneLabel position={(() => { const point = curve.getPointAt(0.5).add(new Vector3(0, 0.28, 0)); return [point.x, point.y, point.z] as Position; })()} name={`${bidirectional ? '↔ ' : ''}${metricLabel}`}
          color={color} scale={0.5} visible={!subdued} hovered={active} screenSpace replaceOnHover details={metricDetails} userData={{ pickPriority: -3 }} />)}
      <group ref={beads}>
        {Array.from({ length: beadCount }, (_, index) => {
          const point = curve.getPointAt((phase.current + index / beadCount) % 1);
          return (
            <mesh key={index} position={point}>
              <sphereGeometry args={[beadRadius, 8, 6]} />
              <meshBasicMaterial color={beadColors[index]} transparent opacity={beadOpacity} />
            </mesh>
          );
        })}
      </group>
    </group>
  );
}
