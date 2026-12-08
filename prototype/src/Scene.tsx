import { Edges, Html, Line as DreiLine, OrbitControls, PointerLockControls, useCursor } from '@react-three/drei';
import { Canvas, events, useFrame, useThree } from '@react-three/fiber';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type { ElementRef, ReactNode } from 'react';
import { Box3, Color, CubicBezierCurve3, CurvePath, Group, InstancedMesh, LineCurve3, MathUtils, Matrix4, OrthographicCamera, Quaternion, Shape, Vector3 } from 'three';
import { compactSiteThreshold, externalMarkerSize, namespaceArrowTarget, namespaceDirections, revealNamespaceOnNodes, scopedNodeFloors } from './map';
import type { ChildMode, NamespaceDirection, Position, Room, Route, Site } from './map';
import { formatMilliseconds, formatPacketsPerSecond, formatRate } from './topology';
import type { Layout, Metric, Topology } from './topology';
import type { FilteredInventory } from './filters';
import { SceneLabel } from './SceneLabel';
import { SceneWheel } from './SceneWheel';
import { OwnerPods } from './OwnerPods';
import { SceneGroups } from './SceneGroups';
import type { SiteGroup } from './site-groups';
import { dnsSeverity } from './topology';
import { endpointColors, ownerPodsPerPage, podLayoutOffset, podPreviewLimit } from './pod-layout';
import { categoricalColor, namespacePalette, ownerPalette, podPalette } from './colors';
import type { EndpointHighlights } from './pod-layout';

type HoveredLabel = { key: string; namespace?: string };
type LabelHover = (key: string, hovered: boolean, namespace?: string) => void;
type RouteHover = (id: string, hovered: boolean) => void;
type MovementAction = 'forward' | 'back' | 'left' | 'right' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

function movementAction(event: KeyboardEvent): MovementAction | undefined {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') return event.key;
  const key = event.key.toLowerCase();
  // Letter fallbacks cover the displayed keys on both QWERTY and AZERTY.
  if (key === 'z' || key === 'w' || event.code === 'KeyW' || event.code === 'KeyZ') return 'forward';
  if (key === 'q' || key === 'a' || event.code === 'KeyQ' || event.code === 'KeyA') return 'left';
  if (key === 's' || event.code === 'KeyS') return 'back';
  if (key === 'd' || event.code === 'KeyD') return 'right';
  return undefined;
}

function isTypingTarget(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  return Boolean(element?.matches?.('input, textarea, select, button, [contenteditable="true"]') ||
    element?.closest?.('[role="region"], .group-members'));
}

const topologyEvents: typeof events = state => ({
  ...events(state),
  // Active pod bodies win direct hits. Owner labels and wider traffic hit areas are fallbacks.
  filter: hits => hits.sort((a, b) =>
    (b.object.userData.pickPriority ?? 0) - (a.object.userData.pickPriority ?? 0)),
});

function hoverEvents(key: string, onHover: LabelHover, namespace?: string) {
  return {
    onPointerOver: (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      onHover(key, true, namespace);
    },
    onPointerOut: () => onHover(key, false),
  };
}

const chevron = new Shape()
  .moveTo(-0.34, -0.06).lineTo(0, 0.29).lineTo(0.34, -0.06)
  .lineTo(0.22, -0.18).lineTo(0, 0.05).lineTo(-0.22, -0.18).closePath();

function ownerColor(ownerId: string, fallback: string) {
  let hash = 0;
  for (const character of ownerId) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return ownerPalette[Math.abs(hash) % ownerPalette.length] ?? fallback;
}

function NamespaceArrow({ site, direction, hovered, hover, onStep }: {
  direction: NamespaceDirection;
  site: Site; hovered: boolean; hover: ReturnType<typeof hoverEvents>;
  onStep: (id: string, direction: NamespaceDirection) => void;
}) {
  const offset = 0.42;
  return (
    <group position={[direction * offset, 0, 0]} {...hover}
      onClick={event => { event.stopPropagation(); onStep(site.id, direction); }}>
      <mesh name={namespaceArrowTarget} userData={{ nodeId: site.id }} scale={0.7}
        rotation={[0, 0, direction === 1 ? Math.PI : 0]}>
        <shapeGeometry args={[chevron]} />
        <meshBasicMaterial color={hovered ? '#fff0b6' : '#ffd375'} />
      </mesh>
    </group>
  );
}

function OwnerPageArrow({ ownerId, direction, hovered, hover, onStep }: { ownerId: string; direction: NamespaceDirection; hovered: boolean;
  hover: ReturnType<typeof hoverEvents>; onStep: (id: string, direction: NamespaceDirection) => void }) {
  const offset = 0.42;
  return (
    <group position={[direction * offset, 0, 0]} {...hover}
      onClick={event => { event.stopPropagation(); onStep(ownerId, direction); }}>
      <mesh name="owner-page-arrow" userData={{ ownerId }} scale={0.7}
        rotation={[0, 0, direction === 1 ? Math.PI : 0]}>
        <shapeGeometry args={[chevron]} />
        <meshBasicMaterial color={hovered ? '#fff0b6' : '#ffd375'} />
      </mesh>
    </group>
  );
}

function DirectPodMesh({ room, color, active, hoveredLabel, onHover, onPod }: {
  room: Room; color: string; active: boolean; hoveredLabel: string | null; onHover: LabelHover; onPod: (id: string, parentId?: string) => void;
}) {
  const pod = room.pods[0];
  const label = `room:${room.id}`;
  const hovered = active || hoveredLabel === label;
  const podColor = categoricalColor(pod.id, podPalette);
  return <group position={room.position}>
    {/* Match the compact owner-pod cell dimensions. Direct pods share the
        same grid cell as owned pods and should not become oversized merely
        because they have no workload-owner wrapper. */}
    <mesh position={[0, -0.035, 0]} {...hoverEvents(label, onHover)}
      onClick={event => { event.stopPropagation(); if (event.delta <= 4) onPod(pod.id); }}>
      <boxGeometry args={[0.21, 0.14, 0.17]} />
      <meshStandardMaterial color={active ? '#ffc660' : podColor} emissive={active ? '#ffc660' : podColor} emissiveIntensity={hovered ? 0.65 : 0.22} />
    </mesh>
    <SceneLabel position={[0, 0.1, 0]} name={pod.name} color="#edf5ff" details={[pod.ip, pod.node]}
      visible={false} hovered={hoveredLabel === label && !active} screenSpace replaceOnHover {...hoverEvents(label, onHover)}
      onClick={event => { event.stopPropagation(); if (event.delta <= 4) onPod(pod.id); }} />
  </group>;
}

function RoomMesh({ room, color, active, selected, showPods, onSelect, hoveredLabel, onHover, highlights, onPod, ownerPodPage, pageSize, hoveredPodId }: {
  room: Room; color: string; active: boolean; selected: boolean; showPods: boolean; onSelect: (parentId?: string) => void;
  hoveredLabel: string | null; onHover: LabelHover;
  highlights: EndpointHighlights; onPod: (id: string, parentId?: string) => void; ownerPodPage?: { ownerId: string; index: number }; pageSize?: number; hoveredPodId?: string;
}) {
  const count = `${room.pods.length} ${room.pods.length === 1 ? 'pod' : 'pods'}`;
  const label = `room:${room.id}`;
  if (room.ownerKind === 'Pod') return <DirectPodMesh room={room} color={color} active={active || highlights.get(room.pods[0].id) === 'selected'}
    hoveredLabel={hoveredLabel} onHover={onHover} onPod={onPod} />;
  return (
    <group position={room.position}>
      {!showPods && <group {...hoverEvents(label, onHover)} onClick={event => { event.stopPropagation(); onSelect(); }}>
        <group position={[0, podLayoutOffset(true), 0]}>
          <OwnerPods pods={[]} color={ownerColor(room.ownerId, color)} active={active} compact highlights={highlights}
            hoveredLabel={hoveredLabel} onHover={onHover} onPod={onPod} />
        </group>
      </group>}
      {showPods && <group position={[0, podLayoutOffset(true), 0]} {...hoverEvents(label, onHover)}
        onClick={event => { event.stopPropagation(); onSelect(); }}>
          <OwnerPods pods={room.pods} color={color} active={active} compact highlights={highlights}
            page={ownerPodPage?.ownerId === room.ownerId ? ownerPodPage.index : 0} pageSize={pageSize}
            externallyHoveredPodId={hoveredPodId} hoveredLabel={hoveredLabel} onHover={onHover} onPod={onPod} />
      </group>}
      <SceneLabel position={[0, -0.13, 0.52]} name={room.name} visible={false} detailsBelow
        details={showPods ? [`${room.ownerKind} · ${count}`, ...(room.pods.length > podPreviewLimit(true) ? [`${podPreviewLimit(true)} pods shown`] : [])] : [room.ownerKind]}
        color={active ? '#a8fbf2' : '#edf5ff'} hovered={hoveredLabel === label && !selected} screenSpace {...hoverEvents(label, onHover)}
        onClick={event => { event.stopPropagation(); onSelect(); }} />
    </group>
  );
}

function ResourceMesh({ site, resource, hoveredLabel, onHover, highlights, onPod, onPeer }: {
  site: Site; resource: NonNullable<Site['resource']>; hoveredLabel: string | null;
  onHover: LabelHover; highlights: EndpointHighlights; onPod: (id: string) => void; onPeer: (id: string) => void;
}) {
  const pod = resource.kind === 'pod' ? resource.pod : undefined;
  const peer = resource.kind === 'ip' ? resource.external : undefined;
  const key = pod ? `pod:${pod.id}` : `site:${site.id}`;
  const hover = hoverEvents(key, onHover);
  const role = highlights.get(site.id);
  const hovered = hoveredLabel === key;
  const color = role ? endpointColors[role] : pod ? categoricalColor(pod.id, podPalette) : resource.color;
  const openResource = pod || peer ? (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (event.delta > 4) return;
    if (pod) onPod(pod.id);
    else if (peer) onPeer(peer.id);
  } : undefined;
  return (
    <group position={[site.x, site.externalLevel ?? 0, site.z]}>
      <mesh position={[0, resource.height / 2, 0]} {...hover} onClick={openResource}
        userData={{ pickPriority: pod && role ? 1 : 0 }}>
        {pod ? <boxGeometry args={[1.65, resource.height, 1.3]} /> : <octahedronGeometry args={[resource.height / 2]} />}
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={hovered || role ? 0.65 : 0.22} />
      </mesh>
      <SceneLabel position={pod ? [0, resource.height, 0] : [0, 0.15, 1.75]} name={site.name}
        color={pod ? '#edf5ff' : '#ffe4b6'} details={pod ? [pod.ip, site.detail] : [site.detail]}
        visible={!pod} hovered={hovered && role !== 'selected'} screenSpace replaceOnHover {...hover} onClick={openResource} />
    </group>
  );
}

function SiteMesh({ site, activeOwners, hoveredLabel, highlightedNamespace, namespaceNodeCount, showPods, detailLevel = 3, hideFloorLabels, selectedNamespaceId, hoveredNodeChildId,
  onHover, onOwner, onNamespace, onPeer, browsing, onBrowseNode, onStepFloor, onStepNamespaceChildren, ownerPodPage, onStepOwnerPods, hoveredPodId, hoveredOwnerId, childPageSize, highlights, onPod, showChildPreviews, occludedChildren, occludedSites }: {
  site: Site; activeOwners: Set<string>; hoveredLabel: string | null; showPods: boolean; hideFloorLabels?: boolean; selectedNamespaceId?: string; hoveredNodeChildId?: string; onHover: LabelHover;
  highlightedNamespace?: string; namespaceNodeCount: number;
  onOwner: (id: string, parentId?: string) => void; onNamespace: (id: string, sourceId?: string) => void; onPeer: (id: string) => void;
  browsing: boolean; onBrowseNode?: (id: string) => void; detailLevel?: 0 | 1 | 2 | 3;
  showChildPreviews?: boolean;
  onStepFloor?: (id: string, direction: NamespaceDirection) => void;
  onStepNamespaceChildren?: (id: string, direction: NamespaceDirection) => void;
  ownerPodPage?: { ownerId: string; index: number }; onStepOwnerPods?: (id: string, direction: NamespaceDirection) => void;
  hoveredPodId?: string; childPageSize?: number;
  hoveredOwnerId?: string; occludedChildren?: Set<string>; occludedSites?: Set<string>;
  highlights: EndpointHighlights; onPod: (id: string, parentId?: string) => void;
}) {
  if (site.resource) return <ResourceMesh site={site} resource={site.resource} hoveredLabel={hoveredLabel}
    onHover={onHover} highlights={highlights} onPod={onPod} onPeer={onPeer} />;

  const height = site.floors.at(-1)?.y ?? 0;
  const siteWidth = site.floorWidth ?? 5.7;
  const siteDepth = site.floorDepth ?? 4.1;
  const activeOwner = Boolean(site.owner && activeOwners.has(site.id));
  // Owner-level emphasis takes precedence over its containing namespace. This
  // keeps the parent floor from competing visually with the selected/hovered
  // workload owner or pod.
  const ownerHighlightActive = activeOwners.size > 0 || Boolean(hoveredOwnerId || hoveredNodeChildId);
  const namespaceMatch = ownerHighlightActive ? undefined : site.floors.find(floor => floor.namespace === highlightedNamespace);
  const itemSelected = activeOwner || browsing || Boolean(site.namespace && selectedNamespaceId === site.id);
  const showChildControls = showChildPreviews || itemSelected;
  const idle = site.external?.flows === 0;
  const markerSize = site.external ? externalMarkerSize(site.external.mbps) : 0;
  const externalY = site.externalLevel ?? markerSize + 0.08;
  const peerRole = highlights.get(site.id);
  const peerColor = peerRole && endpointColors[peerRole];
  // The shared external gateway already carries the "External traffic" label.
  // Keep labels for address-bearing peers, but avoid rendering the generic
  // fallback a second time on the external peer itself.
  const showExternalSiteLabel = !(site.external && site.name.trim().toLowerCase() === 'external traffic');
  const siteLabel = `site:${site.id}`;
  const siteHover = hoverEvents(siteLabel, onHover);
  const siteDetails = [site.detail];
  const hiddenUnit = site.namespace ? 'item' : hideFloorLabels ? (showPods ? 'resource' : 'owner') : 'namespace';
  const hiddenOwners = site.namespace ? site.floors[0]?.hidden : 0;
  if (hiddenOwners) siteDetails.push(`${hiddenOwners} more ${hiddenOwners === 1 ? 'workload owner' : 'workload owners'}`);
  const podCount = site.owner && `${site.owner.pods.length} ${site.owner.pods.length === 1 ? 'pod' : 'pods'}`;
  const ownerCaption = site.owner && `${site.owner.kind} · ${podCount}`;
  const ownerPodsHidden = Boolean(site.owner && site.owner.pods.length > (site.owner.pageSize ?? ownerPodsPerPage));
  const ownerPageSize = site.owner?.pageSize ?? ownerPodsPerPage;
  const ownerPageCount = site.owner ? Math.ceil(site.owner.pods.length / ownerPageSize) : 0;
  const ownerPage = site.owner && ownerPodPage?.ownerId === site.id ? Math.min(ownerPodPage.index, Math.max(0, ownerPageCount - 1)) : 0;
  const ownerArrow = (direction: NamespaceDirection) => showChildControls && onStepOwnerPods && ownerPageCount > 1 &&
    ((direction < 0 && ownerPage > 0) || (direction > 0 && ownerPage < ownerPageCount - 1)) &&
    <OwnerPageArrow ownerId={site.id} direction={direction} hovered={hoveredLabel === siteLabel} hover={siteHover} onStep={onStepOwnerPods} />;
  if (ownerCaption) siteDetails.push(ownerCaption);
  if (site.owner && site.owner.pods.length > ownerPageSize) siteDetails.push(`${ownerPageSize} pods shown`);
  if (site.pods !== undefined) {
    const hiddenChildren = site.hidden ? ` · ${site.hidden} ${site.hidden === 1 ? hiddenUnit : `${hiddenUnit}s`} hidden` : '';
    siteDetails.push(`${site.pods} ${site.pods === 1 ? 'pod' : 'pods'}${hiddenChildren}`);
  }
  const openSite = site.owner || site.namespace || site.external || (site.pods !== undefined && onBrowseNode) ? (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    if (event.delta > 4) return;
    if (site.owner) onOwner(site.id);
    else if (site.namespace) onNamespace(site.namespace);
    else if (site.external) onPeer(site.id);
    else onBrowseNode?.(site.id);
  } : undefined;
  if (openSite && site.pods !== undefined) {
    siteDetails.push(!(onStepFloor || onStepNamespaceChildren) ? 'Click to zoom in' : site.namespacePage ?
      'Scroll or click an arrow to browse namespaces' : 'Click to browse namespaces');
  }
  const directions = namespaceDirections(site);
  const pageStep = site.namespace ? onStepNamespaceChildren : onStepFloor;
  const arrow = (direction: NamespaceDirection) => showChildControls && pageStep && directions.includes(direction) && (
    <NamespaceArrow site={site} direction={direction} hovered={hoveredLabel === siteLabel} hover={siteHover} onStep={pageStep} />
  );
  return (
    <group>
      {!site.owner && !site.external && <mesh position={[site.x, 0.06, site.z]} {...siteHover} onClick={openSite}>
        <boxGeometry args={[siteWidth + 0.36, 0.15, siteDepth + 0.4]} />
        <meshStandardMaterial color={activeOwner || browsing ? '#36818c' : site.external && !idle ? '#4b3c42' : '#172c44'} />
      </mesh>}
      {site.owner && (
        <group position={[site.x, podLayoutOffset(false), site.z]} {...siteHover} onClick={openSite}>
          <OwnerPods pods={site.owner.preview !== false || activeOwner ? site.owner.pods : []} page={ownerPage} pageSize={ownerPageSize} color={site.owner.color} active={activeOwner} highlights={highlights}
          hoveredLabel={hoveredLabel} externallyHoveredPodId={hoveredPodId} onHover={onHover} onPod={onPod} />
        </group>
      )}
      {site.external && (
        <mesh position={[site.x, externalY - markerSize - 0.08, site.z]} {...siteHover} onClick={openSite}>
          <boxGeometry args={[Math.max(2.4, markerSize * 3.4), 0.16, Math.max(2.4, markerSize * 3.4)]} />
          <meshBasicMaterial color="#6d5942" transparent opacity={0.62} />
        </mesh>
      )}
      {site.external && (
        <mesh position={[site.x, externalY, site.z]} {...siteHover} onClick={openSite}>
          <octahedronGeometry args={[markerSize]} />
          <meshStandardMaterial color={peerColor ?? (idle ? '#8293aa' : '#f5c481')}
            emissive={peerColor ?? (idle ? '#000000' : '#9c633a')} emissiveIntensity={peerColor ? 0.8 : 0.45} wireframe={idle} />
        </mesh>
      )}
      {site.pods !== undefined && [-1, 1].flatMap(side => [-1, 1].map(depth => (
        <mesh key={`corner-${side}-${depth}`} position={[site.x + side * (siteWidth / 2 - 0.22), Math.max(height, 0.3) / 2, site.z + depth * (siteDepth / 2 - 0.26)]}
          {...siteHover} onClick={openSite}>
          <boxGeometry args={[0.055, Math.max(height, 0.3), 0.055]} />
          <meshBasicMaterial color={site.nodeColor ?? '#3e5670'} />
        </mesh>
      )))}
      {site.pods !== undefined && <>
        {[-1, 1].map(side => <mesh key={`front-${side}`} position={[site.x, Math.max(height, 0.3) + 0.02, site.z + side * (siteDepth / 2 - 0.26)]}
          {...siteHover} onClick={openSite}>
          <boxGeometry args={[siteWidth - 0.5, 0.055, 0.055]} />
          <meshBasicMaterial color={site.nodeColor ?? '#3e5670'} />
        </mesh>)}
        {[-1, 1].map(side => <mesh key={`side-${side}`} position={[site.x + side * (siteWidth / 2 - 0.22), Math.max(height, 0.3) + 0.02, site.z]}
          {...siteHover} onClick={openSite}>
          <boxGeometry args={[0.055, 0.055, siteDepth - 0.52]} />
          <meshBasicMaterial color={site.nodeColor ?? '#3e5670'} />
        </mesh>)}
      </>}
            {!occludedSites?.has(site.id) && detailLevel > 0 && site.floors.map(floor => {
        const floorLabel = `floor:${site.id}:${floor.namespace}`;
        const floorHover = hideFloorLabels ? siteHover : site.namespace ? siteHover : hoverEvents(floorLabel, onHover, floor.namespace);
        const highlighted = floor === namespaceMatch;
        const ownerCount = `${floor.owners} ${floor.owners === 1 ? 'workload owner' : 'workload owners'}`;
        const openNamespace = (event: ThreeEvent<MouseEvent>) => {
          event.stopPropagation();
          if (!hideFloorLabels) onNamespace(floor.namespace, site.namespace ? undefined : site.id);
        };
        return (
          <group key={floor.namespace}>
            <mesh position={[site.x, floor.y, site.z]} {...floorHover} onClick={openNamespace}>
              <boxGeometry args={[floor.width, 0.13, floor.depth]} />
              <meshStandardMaterial color={floor.owners ? '#263e57' : '#202b3c'} metalness={0.18} roughness={0.8}
                emissive={floor.color} emissiveIntensity={highlighted ? 0.65 : 0} />
            </mesh>
            <mesh position={[site.x, floor.y, site.z + floor.depth / 2 + 0.02]} {...floorHover} onClick={openNamespace}>
              <boxGeometry args={[floor.width, highlighted ? 0.16 : 0.08, 0.045]} />
              <meshBasicMaterial color={floor.color} />
            </mesh>
            {!site.namespace && !hideFloorLabels && (
              <SceneLabel position={[site.x, floor.y + 0.22, site.z + floor.depth / 2 + 0.09]} name={floor.namespace}
                color={floor.color} replaceOnHover details={[`${site.name} · ${ownerCount}`,
                  ...(highlighted ? [`Pods on ${namespaceNodeCount} ${namespaceNodeCount === 1 ? 'node' : 'nodes'}`] : []),
                  ...(floor.hidden ? [`${floor.hidden} more ${floor.hidden === 1 ? 'workload owner' : 'workload owners'}`] : [])]}
                hovered={hoveredLabel === floorLabel} screenSpace {...floorHover} onClick={openNamespace} />
            )}
            {floor.rooms.filter(room => room.ownerKind !== 'Pod' ? detailLevel >= 2 : detailLevel >= 3)
              .filter(room => !occludedChildren?.has(room.id) &&
                !room.pods.some(pod => occludedChildren?.has(pod.id))).map(room => (
            <RoomMesh key={room.id} room={room} color={floor.color} active={activeOwners.has(room.ownerId) || hoveredOwnerId === room.ownerId || hoveredNodeChildId === room.ownerId || (room.ownerKind === 'Pod' && hoveredNodeChildId === room.pods[0]?.id)} selected={activeOwners.has(room.ownerId)} showPods={showPods}
                onSelect={() => room.ownerKind === 'Pod' ? onPod(room.pods[0].id, site.id) : onOwner(room.ownerId, site.id)}
                hoveredLabel={hoveredLabel} onHover={onHover} highlights={highlights} ownerPodPage={ownerPodPage} pageSize={childPageSize} hoveredPodId={hoveredPodId} onPod={id => onPod(id, site.id)} />
            ))}
          </group>
        );
      })}
      {showExternalSiteLabel && <SceneLabel position={[site.x, site.external ? externalY - markerSize + 0.08 : 0.19,
        site.external ? site.z + Math.max(2.4, markerSize * 3.4) / 2 + 0.3 : site.z + (site.owner ? 2.84 : (site.floorDepth ?? 4.5) / 2 + 0.58)]} name={site.name} details={siteDetails}
        caption={site.hidden > 0 ? `${showChildControls ? '+' : ''}${site.hidden} ${hiddenUnit}${site.hidden === 1 ? '' : 's'}` : ownerCaption}
        color={activeOwner || browsing ? '#a8fbf2' : idle ? '#afbed2' : site.external ? '#ffe4b6' : '#edf5ff'}
        scale={site.owner ? 0.8 : 1} detailsBelow={Boolean(site.owner)} hovered={hoveredLabel === siteLabel && !activeOwner && !(site.namespace && selectedNamespaceId === site.id)}
        screenSpace
        replaceOnHover={Boolean(site.namespace)} {...(site.namespace || site.external ? siteHover : {})}
        userData={{ pickPriority: site.owner ? -1 : 0 }} onClick={openSite}
        leading={<>{arrow(-1)}{ownerPodsHidden && ownerArrow(-1)}</>}
        trailing={<>{arrow(1)}{ownerPodsHidden && ownerArrow(1)}</>} />}
    </group>
  );
}

function flowCurve({ source, destination }: Route, lane: number, sharedSource = true, sharedDestination = true, directSource = true, directDestination = true, sharedLift?: number) {
  const start = new Vector3(...source.position).add(new Vector3(0, source.isPod ? 0.03 : 0.35, 0));
  const end = new Vector3(...destination.position).add(new Vector3(0, destination.isPod ? 0.03 : 0.35, 0));
  if (!source.external && !destination.external) return internalCableCurve(start, end, lane, sharedSource, sharedDestination, directSource, directDestination, source.rearZ, destination.rearZ, source.sideLeft, source.sideRight, destination.sideLeft, destination.sideRight, sharedLift, source.groundRear, destination.groundRear);
  return externalGatewayCurve(start, end, source.gatewayZ ?? destination.gatewayZ, lane);
}

function externalGatewayCurve(start: Vector3, end: Vector3, gatewayZ: number | undefined, lane: number) {
  const gatewayY = Math.max(start.y, end.y, 6.0) + 2.2 + Math.abs(lane - 1.5) * 0.12;
  const trunkZ = gatewayZ ?? Math.min(start.z, end.z) - 2.5;
  const bend = (end.x < start.x ? -1 : 1) * (0.8 + Math.abs(lane - 1.5) * 0.18);
  return new CubicBezierCurve3(
    start,
    new Vector3(start.x, gatewayY, trunkZ + bend),
    new Vector3(end.x, gatewayY, trunkZ + bend),
    end,
  );
}

function internalCableCurve(start: Vector3, end: Vector3, lane: number, sharedStart = true, sharedEnd = true, directStart = true, directEnd = true, startRearZ?: number, endRearZ?: number, startSideLeft?: number, startSideRight?: number, endSideLeft?: number, endSideRight?: number, sharedLift?: number, startGroundRear?: boolean, endGroundRear?: boolean) {
  const path = new CurvePath<Vector3>();
  const points = internalCablePoints(start, end, lane, sharedStart, sharedEnd, directStart, directEnd, startRearZ, endRearZ, startSideLeft, startSideRight, endSideLeft, endSideRight, sharedLift, startGroundRear, endGroundRear);
  for (let index = 1; index < points.length; index += 1) path.add(new LineCurve3(points[index - 1], points[index]));
  return path;
}

function internalCablePoints(start: Vector3, end: Vector3, lane: number, sharedStart = true, sharedEnd = true, directStart = true, directEnd = true, startRearZ?: number, endRearZ?: number, startSideLeft?: number, startSideRight?: number, endSideLeft?: number, endSideRight?: number, sharedLift?: number, startGroundRear = false, endGroundRear = false) {
  if (start.distanceToSquared(end) < 0.01) {
    const lift = start.clone().add(new Vector3(0, 2.4 + lane * 0.16, 0));
    return [start, lift, end];
  }
  // Prefer the shared endpoint's parent perimeter so routes fan out from a
  // stable trunk when several cables use the same source or destination.
  const rearZ = sharedStart && startRearZ !== undefined ? startRearZ :
    sharedEnd && endRearZ !== undefined ? endRearZ : Math.min(start.z, end.z) - 2.25;
  const laneIndex = Math.abs(lane) % 8;
  const laneZ = (Math.floor(laneIndex / 3) - 1) * 0.34;
  const towerFallback = startRearZ !== undefined || endRearZ !== undefined;
  const routedStart = directStart ? start : new Vector3(start.x, startGroundRear ? 0 : start.y, rearZ);
  const routedEnd = directEnd ? end : new Vector3(end.x, endGroundRear ? 0 : end.y, rearZ);
  const startExit = directStart ? new Vector3(start.x, start.y, startRearZ ?? start.z) : routedStart;
  const endExit = directEnd ? new Vector3(end.x, end.y, endRearZ ?? end.z) : routedEnd;
  // With no fan-in/fan-out, keep displayed resources at their exact endpoint
  // and use a short, fully orthogonal overhead route.
  if (!sharedStart && !sharedEnd && startRearZ === undefined && endRearZ === undefined) {
    const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
    return [directStart ? start : routedStart, startExit, new Vector3(startExit.x, lift, startExit.z),
      new Vector3(endExit.x, lift, startExit.z), new Vector3(endExit.x, lift, endExit.z), endExit, directEnd ? end : routedEnd];
  }
  // In a node tower, use an outside side corridor after leaving the rear
  // edge. This keeps the final turn to a pod/owner from crossing other
  // children between the rear and the destination.
  if (startRearZ !== undefined || endRearZ !== undefined) {
    const sideRight = Math.max(startSideRight ?? start.x + 3.2, endSideRight ?? end.x + 3.2);
    const sideLeft = Math.min(startSideLeft ?? start.x - 3.2, endSideLeft ?? end.x - 3.2);
    const sideX = (start.x + end.x) >= 0 ? sideRight : sideLeft;
    const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
    const startLift = new Vector3(startExit.x, lift, startExit.z);
    const laneOffset = (sharedStart || sharedEnd) ? laneZ : 0;
    const startSideBase = new Vector3(sideX, lift, startExit.z);
    const startSide = new Vector3(sideX, lift, startExit.z + laneOffset);
    // Turn at the destination's actual row, then approach from the side and
    // descend directly onto it. Returning through endExit would send the
    // cable forward from the rear and cross unrelated pods in front rows.
    const destinationZ = directEnd ? end.z : endExit.z;
    const endSide = new Vector3(sideX, lift, destinationZ + laneOffset);
    const endSideBase = new Vector3(sideX, lift, destinationZ);
    const endApproach = new Vector3(end.x, lift, destinationZ);
    return [directStart ? start : routedStart, startExit, startLift, startSideBase, startSide,
      endSide, endSideBase, endApproach, directEnd ? end : routedEnd];
  }
  // Aggregate namespace/node endpoints use a shared rear-perimeter trunk.
  // Concrete displayed pods/owners keep their direct vertical connection;
  // only the fan-in/fan-out lanes are offset.
  const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
  const trunkZ = rearZ + ((sharedStart || sharedEnd) ? laneZ : 0);
  const startLift = new Vector3(startExit.x, lift, startExit.z);
  const endLift = new Vector3(endExit.x, lift, endExit.z);
  const startTrunk = new Vector3(startLift.x, lift, trunkZ);
  const endTrunk = new Vector3(endLift.x, lift, trunkZ);
  return [directStart ? start : routedStart, startExit, startLift, startTrunk,
    endTrunk, endLift, endExit, directEnd ? end : routedEnd];
}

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

function internalCableLabelPlacements(points: Vector3[], lane: number) {
  const candidates: { from: Vector3; dx: number; dz: number; length: number; heading: number }[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    // Labels belong on long horizontal cable runs only. This prevents them
    // from landing inside a 90-degree elbow or on a vertical drop.
    if (length < 4.5 || Math.abs(to.y - from.y) > 0.08) continue;
    let yaw = Math.atan2(-dz, dx);
    if (yaw > Math.PI / 2) yaw -= Math.PI;
    if (yaw < -Math.PI / 2) yaw += Math.PI;
    candidates.push({ from, dx, dz, length, heading: yaw });
  }
  const segment = candidates.sort((a, b) => b.length - a.length)[0];
  if (!segment) return [];
  // Keep one label per cable and stagger parallel lanes along the trunk so
  // labels do not form a colliding vertical stack.
  const fractions = [0.32, 0.5, 0.68, 0.41];
  const fraction = fractions[Math.abs(lane) % fractions.length];
  return [{
    position: [segment.from.x + segment.dx * fraction, segment.from.y + 0.28, segment.from.z + segment.dz * fraction] as Position,
    heading: segment.heading,
  }];
}

function FlowMesh({ flow, metric, running, highlighted, subdued, lane, detailLevel,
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

function SiteMarkers({ sites, diamond, wireframe = false, highlightedNamespace, onPick, onHover }: {
  sites: Site[]; diamond?: boolean; wireframe?: boolean; highlightedNamespace?: string; onPick: (site: Site) => void; onHover: LabelHover;
}) {
  const markers = useRef<InstancedMesh>(null);
  const hitAreas = useRef<InstancedMesh>(null);
  const resourceBatch = Boolean(sites[0]?.resource);
  useLayoutEffect(() => {
    const mesh = markers.current;
    if (!mesh) return;
    const targets = hitAreas.current;
    const matrix = new Matrix4();
    const color = new Color();
    sites.forEach((site, index) => {
      const resource = site.resource;
      const height = resource?.height ?? (site.owner ? 0.35 : (site.floors.at(-1)?.y ?? 0) + 0.18);
      const y = height / 2;
      if (diamond) {
        const radius = resource ? resource.height / 2 : Math.max(0.72, externalMarkerSize(site.external?.mbps ?? 0));
        matrix.makeScale(radius, radius, radius).setPosition(site.x, (site.externalLevel ?? 0) + radius + (resource ? 0 : 0.08), site.z);
      } else {
        matrix.makeScale(resource ? 1.65 : site.owner ? 3.72 : site.floorWidth ?? 6.06, height, resource ? 1.3 : site.owner ? 2.52 : site.floorDepth ?? 4.5)
          .setPosition(site.x, height / 2, site.z);
      }
      const tone = resource?.color ?? (site.external ? (site.external.flows ? '#f5c481' : '#8293aa') :
        site.floors.find(floor => floor.namespace === highlightedNamespace)?.color ?? site.owner?.color ??
        (site.namespace ? site.floors[0]?.color : undefined) ?? (site.pods ? '#46799a' : '#294762'));
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, color.set(tone));
      if (targets) {
        // Keep the marker clickable at overview scale without enlarging its visible glyph.
        const footprint = diamond ? Math.max(height, 3.2) : Math.max(site.floorWidth ?? 3.2, site.floorDepth ?? 3.2);
          matrix.makeScale(footprint, Math.max(height, 1.5), footprint).setPosition(site.x, (site.externalLevel ?? 0) + y, site.z);
        targets.setMatrixAt(index, matrix);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    if (targets) {
      targets.instanceMatrix.needsUpdate = true;
      targets.computeBoundingSphere();
    }
  }, [sites, diamond, highlightedNamespace]);
  if (!sites.length) return null;

  if (wireframe && !diamond) {
    return <WireframeSiteMarkers sites={sites} highlightedNamespace={highlightedNamespace} onPick={onPick} onHover={onHover} />;
  }

  function hover(event: ThreeEvent<PointerEvent>, over: boolean) {
    const site = event.instanceId === undefined ? undefined : sites[event.instanceId];
    if (!site) return;
    if (over) event.stopPropagation();
    onHover(`site:${site.id}`, over, site.namespace);
  }

  return (
    <group
      onPointerOver={event => hover(event, true)} onPointerOut={event => hover(event, false)}
      onClick={event => {
        const site = event.instanceId === undefined ? undefined : sites[event.instanceId];
        if (!site || event.delta > 4) return;
        event.stopPropagation();
        onPick(site);
      }}>
      <instancedMesh ref={markers} args={[undefined, undefined, sites.length]} name={diamond ? 'peer-markers' : 'site-markers'}>
        {diamond ? <octahedronGeometry /> : <boxGeometry />}
        <meshStandardMaterial wireframe={wireframe} />
      </instancedMesh>
      {resourceBatch && (
        <instancedMesh ref={hitAreas} args={[undefined, undefined, sites.length]} visible={false} userData={{ pickPriority: -1 }}>
          <boxGeometry />
        </instancedMesh>
      )}
    </group>
  );
}

function ExternalGatewayPlatform({ sites }: { sites: Site[] }) {
  const externalSites = sites.filter(site => site.external || (site.resource?.kind === 'ip' && site.resource.external));
  const bounds = useMemo(() => {
    if (!externalSites.length) return undefined;
    const radiusFor = (site: Site) => site.external ? externalMarkerSize(site.external.mbps) : (site.resource?.height ?? 1) / 2;
    const left = Math.min(...externalSites.map(site => site.x - radiusFor(site) * 2.1));
    const right = Math.max(...externalSites.map(site => site.x + radiusFor(site) * 2.1));
    const back = Math.min(...externalSites.map(site => site.z - radiusFor(site) * 2.1));
    const front = Math.max(...externalSites.map(site => site.z + radiusFor(site) * 2.1));
    const top = Math.min(...externalSites.map(site => (site.externalLevel ?? 4.5) - radiusFor(site)));
    return { x: (left + right) / 2, z: (back + front) / 2, width: Math.max(9, right - left + 3), depth: Math.max(5.5, front - back + 3), top };
  }, [externalSites]);
  if (!bounds) return null;
  return <group>
    <mesh position={[bounds.x, bounds.top - 0.14, bounds.z]}>
      <boxGeometry args={[bounds.width, 0.08, bounds.depth]} />
      <meshStandardMaterial color="#9a6b3e" emissive="#5d3d25" emissiveIntensity={0.55} transparent opacity={0.28} />
      <Edges color="#f3c278" lineWidth={1.4} toneMapped={false} />
    </mesh>
    <SceneLabel position={[bounds.x, bounds.top + 0.12, bounds.z + bounds.depth / 2 + 0.3]} name="External traffic"
      color="#f3c278" scale={1.1} hovered={false} screenSpace />
  </group>;
}

function markerSpec(site: Site, highlightedNamespace?: string) {
  const resource = site.resource;
  const height = resource?.height ?? (site.owner ? 0.35 : (site.floors.at(-1)?.y ?? 0) + 0.18);
  const tone = resource?.color ?? (site.external ? (site.external.flows ? '#f5c481' : '#8293aa') :
    site.floors.find(floor => floor.namespace === highlightedNamespace)?.color ?? site.owner?.color ??
    (site.namespace ? site.floors[0]?.color : undefined) ?? (site.pods ? '#46799a' : '#294762'));
  return {
    position: [site.x, (site.externalLevel ?? 0) + height / 2, site.z] as [number, number, number],
    scale: [resource ? 1.65 : site.owner ? 3.72 : site.floorWidth ?? 6.06,
      height,
      resource ? 1.3 : site.owner ? 2.52 : site.floorDepth ?? 4.5] as [number, number, number],
    tone,
  };
}

function WireframeSiteMarkers({ sites, highlightedNamespace, onPick, onHover }: {
  sites: Site[]; highlightedNamespace?: string; onPick: (site: Site) => void; onHover: LabelHover;
}) {
  return <group name="wireframe-site-markers">
    {sites.map(site => {
      const spec = markerSpec(site, highlightedNamespace);
      return <group key={site.id} position={spec.position} scale={spec.scale}
        onPointerOver={event => { event.stopPropagation(); onHover(`site:${site.id}`, true, site.namespace); }}
        onPointerOut={() => onHover(`site:${site.id}`, false)}
        onClick={event => { event.stopPropagation(); if (event.delta <= 4) onPick(site); }}>
        <mesh userData={{ pickPriority: -1 }}>
          <boxGeometry />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          <Edges color={spec.tone} lineWidth={1} toneMapped={false} />
        </mesh>
      </group>;
    })}
  </group>;
}

function markerLabelPosition(site: Site): Position {
  if (site.resource?.kind === 'pod') return [site.x, site.resource.height, site.z];
  if (site.resource?.kind === 'ip') return [site.x, (site.externalLevel ?? 0) + 0.15, site.z + 1.75];
  return [site.x, site.external ? (site.externalLevel ?? 1) + 1.0 : (site.floors.at(-1)?.y ?? 0) + 0.22,
    site.z + (site.external ? 1.75 : (site.floorDepth ?? 4.5) / 2 + 0.3)];
}

function CompactSites({ sites, hoveredLabel, highlightedNamespace, onPick, onHover }: {
  sites: Site[]; hoveredLabel: string | null; highlightedNamespace?: string; onPick: (site: Site) => void; onHover: LabelHover;
}) {
  const [labels, setLabels] = useState<Site[]>([]);
  const pose = useRef({ position: new Vector3(), rotation: new Quaternion(), zoom: 0, width: 0, height: 0, sites });
  const projected = useRef(new Vector3());
  const blocks = useMemo(() => sites.filter(site => !site.external && site.resource?.kind !== 'ip'), [sites]);
  const diamonds = useMemo(() => sites.filter(site => site.external || site.resource?.kind === 'ip'), [sites]);
  const hovered = sites.find(site => hoveredLabel === `site:${site.id}`);

  useFrame(({ camera, size }) => {
    const orthographic = camera as OrthographicCamera;
    const previous = pose.current;
    if (previous.sites === sites && previous.zoom === orthographic.zoom &&
      previous.width === size.width && previous.height === size.height &&
      previous.position.equals(camera.position) && previous.rotation.equals(camera.quaternion)) return;
    previous.sites = sites;
    previous.zoom = orthographic.zoom;
    previous.width = size.width;
    previous.height = size.height;
    previous.position.copy(camera.position);
    previous.rotation.copy(camera.quaternion);
    const pixelsPerUnit = size.width * orthographic.zoom / (orthographic.right - orthographic.left);
    if (pixelsPerUnit < 12) {
      if (labels.length) setLabels([]);
      return;
    }

    camera.updateMatrixWorld();
    const visible: Site[] = [];
    const rectangles: { left: number; right: number; top: number; bottom: number }[] = [];
    for (const site of sites) {
      const point = projected.current.set(...markerLabelPosition(site)).project(camera);
      if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1 || Math.abs(point.z) > 1) continue;
      const x = (point.x + 1) * size.width / 2;
      const y = (1 - point.y) * size.height / 2;
      const halfWidth = Math.max(22, (site.name.length * 0.15 + 0.3) * pixelsPerUnit);
      const halfHeight = Math.max(7, 0.45 * pixelsPerUnit);
      const rect = { left: x - halfWidth, right: x + halfWidth, top: y - halfHeight, bottom: y + halfHeight };
      if (rect.left < 0 || rect.right > size.width || rect.top < 0 || rect.bottom > size.height) continue;
      if (rectangles.some(other => rect.left < other.right && rect.right > other.left &&
        rect.top < other.bottom && rect.bottom > other.top)) continue;
      visible.push(site);
      rectangles.push(rect);
    }
    if (labels.length !== visible.length || labels.some((site, index) => site !== visible[index])) setLabels(visible);
  });
  const labelSites = hovered && !labels.includes(hovered) ? [...labels, hovered] : labels;

  return (
    <>
      <SiteMarkers sites={blocks} wireframe highlightedNamespace={highlightedNamespace} onPick={onPick} onHover={onHover} />
      <SiteMarkers sites={diamonds} diamond onPick={onPick} onHover={onHover} />
      {labelSites.map(site => {
        const details = [site.detail];
        if (site.resource?.kind === 'pod') details.unshift(site.resource.pod.ip);
        if (site.owner) details.push(`${site.owner.kind} · ${site.owner.pods.length} pods`);
        if (site.pods !== undefined) details.push(`${site.pods} ${site.pods === 1 ? 'pod' : 'pods'}`);
        if (site.external && site.name.trim().toLowerCase() === 'external traffic') return null;
        return <SceneLabel key={site.id} position={markerLabelPosition(site)} name={site.name}
          color={site.external || site.resource?.kind === 'ip' ? '#ffe4b6' : '#edf5ff'} details={details} scale={0.9}
          visible={labels.includes(site)} hovered={hovered === site} screenSpace replaceOnHover
          userData={{ pickPriority: -1 }}
          {...hoverEvents(`site:${site.id}`, onHover, site.namespace)}
          onClick={event => { event.stopPropagation(); if (event.delta <= 4) onPick(site); }} />;
      })}
    </>
  );
}

function World({ snapshot, inventory, layout, sites, siteGroups, routes, metric, running, namespace, activeOwners, selectedRoute,
  focusRoute, focusSiteId, focusGroupId, focusRevision,
  width: mapWidth, depth: mapDepth, centerZ, boundaryZ, onOwner, onRoute, onNamespace, onPeer, browsingNode, onBrowseNode,
  onStepFloor, onStepNamespaceChildren, ownerPodPage, onStepOwnerPods, hoveredPodId, hoveredOwnerId, selectedNamespaceId, childrenMode, namespacePageSize, childPageSize, hoveredNodeChildId, highlights, onPod, selectedGroupId, onGroup, onGroupScroll, hoveredGroupMemberId, hoveredNodeNamespace, showChildPreviews, focusNestedId, onKeyboardHome, onKeyboardEscape, onKeyboardHelp, onKeyboardDebug, showDebugStats, cameraMode, onCameraMode, hoveredFlowId, visibleGroupMemberIds }: SceneProps) {
  const { width, height } = useThree(state => state.size);
  const camera = useThree(state => state.camera);
  const renderer = useThree(state => state.gl);
  const invalidate = useThree(state => state.invalidate);
  const gpuDiagnostics = useMemo(() => {
    const context = renderer.getContext();
    const debugExtension = context.getExtension('WEBGL_debug_renderer_info') as {
      UNMASKED_VENDOR_WEBGL: number;
      UNMASKED_RENDERER_WEBGL: number;
    } | null;
    const parameter = (name: number, fallback: string | number) => {
      try { return context.getParameter(name) ?? fallback; } catch { return fallback; }
    };
    return {
      webgl: renderer.capabilities.isWebGL2 ? 'WebGL2' : 'WebGL1',
      vendor: debugExtension ? parameter(debugExtension.UNMASKED_VENDOR_WEBGL, 'unavailable') : 'unavailable',
      renderer: debugExtension ? parameter(debugExtension.UNMASKED_RENDERER_WEBGL, 'unavailable') : 'unavailable',
      maxTexture: parameter(context.MAX_TEXTURE_SIZE, 'unavailable'),
      // MAX_SAMPLES is a WebGL2-only constant and is not present in the
      // WebGLRenderingContext TypeScript union.
      maxSamples: renderer.capabilities.isWebGL2 ? parameter(0x8D57, 'unavailable') : 'n/a',
      precision: renderer.capabilities.precision,
    };
  }, [renderer]);
  const [cameraRevision, setCameraRevision] = useState(0);
  const [performance, setPerformance] = useState({ fps: 0, frameMs: 0 });
  const performanceClock = useRef({ elapsed: 0, frames: 0 });
  const cameraLodFrame = useRef<number>();
  const lodFocusKey = useRef<string>();
  const onCameraChange = useCallback(() => {
    if (cameraLodFrame.current !== undefined) return;
    cameraLodFrame.current = requestAnimationFrame(() => {
      cameraLodFrame.current = undefined;
      setCameraRevision(value => value + 1);
    });
  }, []);
  useEffect(() => { invalidate(); }, [invalidate, sites, siteGroups]);
  useFrame((_, delta) => {
    if (!showDebugStats) return;
    // Keep collecting even when the canvas is in demand-rendering mode
    // (for example with reduced-motion enabled).
    if (!running) invalidate();
    const clock = performanceClock.current;
    clock.elapsed += delta;
    clock.frames += 1;
    if (clock.elapsed < 0.5) return;
    const fps = clock.frames / clock.elapsed;
    setPerformance({ fps, frameMs: 1000 / Math.max(fps, 0.001) });
    clock.elapsed = 0;
    clock.frames = 0;
  });
  const canvas = useThree(state => state.gl.domElement);
  const [hoveredLabel, setHoveredLabel] = useState<HoveredLabel | null>(null);
  const [hoveredRoute, setHoveredRoute] = useState<string | null>(null);
  const hoveredSite = hoveredLabel?.key.startsWith('site:') ? sites.find(site => site.id === hoveredLabel.key.slice(5)) : undefined;
  const hoveredResource = hoveredSite?.resource;
  const clickableSite = hoveredSite && (hoveredSite.owner || hoveredSite.namespace || hoveredSite.external || onBrowseNode ||
    hoveredResource?.kind === 'pod' || (hoveredResource?.kind === 'ip' && hoveredResource.external));
  const clickableLabel = hoveredLabel?.key.startsWith('pod:') || hoveredLabel?.key.startsWith('group:');
  useCursor(Boolean(clickableSite || clickableLabel || routes.some(route => route.id === hoveredRoute)), 'pointer', '', canvas);
  const onHover: LabelHover = (key, hovered, namespace) =>
    setHoveredLabel(current => hovered ? { key, namespace } : current?.key === key ? null : current);
  const onRouteHover: RouteHover = (id, hovered) =>
    setHoveredRoute(current => hovered ? id : current === id ? null : current);
  const selectedGroup = siteGroups.find(group => group.id === selectedGroupId);
  const groupFilteredSites = useMemo(() => {
    if (!selectedGroup || !visibleGroupMemberIds) return sites;
    const memberIds = new Set(selectedGroup.memberIds);
    return sites.filter(site => !memberIds.has(site.id) || visibleGroupMemberIds.has(site.id));
  }, [selectedGroup, sites, visibleGroupMemberIds]);
  const groupFilteredGroups = useMemo(() => {
    if (!selectedGroup || !visibleGroupMemberIds) return siteGroups;
    const memberIds = new Set(selectedGroup.memberIds);
    return siteGroups.filter(group => !memberIds.has(group.id) || visibleGroupMemberIds.has(group.id));
  }, [selectedGroup, siteGroups, visibleGroupMemberIds]);
  const ownerHighlightActive = activeOwners.size > 0 || Boolean(hoveredOwnerId || hoveredNodeChildId);
  const highlightedNamespace = layout === 'nodes' && namespace === 'all' && !ownerHighlightActive
    ? hoveredNodeNamespace ?? hoveredLabel?.namespace : undefined;
  const displayedSites = useMemo(() => (
    highlightedNamespace && showChildPreviews ? revealNamespaceOnNodes(snapshot, groupFilteredSites, highlightedNamespace, activeOwners, inventory,
      hoveredNodeNamespace ? browsingNode : undefined, childrenMode, namespacePageSize, childPageSize) : groupFilteredSites
  ), [snapshot, groupFilteredSites, highlightedNamespace, activeOwners, inventory, hoveredNodeNamespace, browsingNode, childrenMode, namespacePageSize, childPageSize, showChildPreviews]);
  const occludedChildren = useMemo(() => {
    const hidden = new Set<string>();
    const direction = new Vector3();
    camera.getWorldDirection(direction);
    // A floor can occlude its rooms only while looking sufficiently down
    // through the building. At side-on angles lower floors remain visible.
    if (direction.y > -0.58) return hidden;
    for (const site of displayedSites) {
      if (site.resource || site.floors.length < 2) continue;
      const floors = [...site.floors].sort((a, b) => a.y - b.y);
      for (let index = 0; index < floors.length - 1; index += 1) {
        const floor = floors[index];
        const blockers = floors.slice(index + 1);
        for (const room of floor.rooms) {
          const [x, , z] = room.position;
          const blocked = blockers.some(blocker =>
            Math.abs(x - site.x) <= blocker.width / 2 && Math.abs(z - site.z) <= blocker.depth / 2);
          if (blocked) {
            hidden.add(room.id);
            room.pods.forEach(pod => hidden.add(pod.id));
          }
        }
      }
    }
    return hidden;
  }, [camera, displayedSites, cameraRevision]);
  const occludedSites = useMemo(() => {
    const hidden = new Set<string>();
    const direction = new Vector3();
    camera.getWorldDirection(direction);
    // Node-to-node occlusion matters at low viewing angles. From above,
    // floors provide the relevant occlusion and this pass stays disabled.
    if (direction.y <= -0.45) return hidden;
    const candidates = displayedSites.filter(site => site.pods !== undefined && !site.resource);
    const boundsFor = (site: Site) => {
      const width = (site.floorWidth ?? 5.7) / 2;
      const depth = (site.floorDepth ?? 4.1) / 2;
      const height = Math.max(site.floors.at(-1)?.y ?? 0.3, 0.3);
      const bounds = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, near: -Infinity, far: Infinity };
      for (const x of [site.x - width, site.x + width]) for (const y of [0, height]) for (const z of [site.z - depth, site.z + depth]) {
        const point = new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        bounds.left = Math.min(bounds.left, point.x);
        bounds.right = Math.max(bounds.right, point.x);
        bounds.bottom = Math.min(bounds.bottom, point.y);
        bounds.top = Math.max(bounds.top, point.y);
        bounds.near = Math.max(bounds.near, point.z);
        bounds.far = Math.min(bounds.far, point.z);
      }
      return bounds;
    };
    const projected = candidates.map(site => ({ site, bounds: boundsFor(site) }));
    for (const back of projected) {
      if (back.site.id === focusSiteId || back.site.id === browsingNode || back.site.namespace === namespace) continue;
      const backWidth = back.bounds.right - back.bounds.left;
      const backHeight = back.bounds.top - back.bounds.bottom;
      const backArea = backWidth * backHeight;
      if (backArea <= 0) continue;
      const protectedByInteraction = back.site.floors.some(floor => floor.rooms.some(room =>
        highlights.has(room.id) || room.pods.some(pod => highlights.has(pod.id))));
      if (protectedByInteraction) continue;
      for (const front of projected) {
        if (front.site.id === back.site.id) continue;
        // In camera space, larger z is closer to an orthographic camera.
        if (front.bounds.far < back.bounds.near - 0.08) continue;
        const overlapWidth = Math.max(0, Math.min(front.bounds.right, back.bounds.right) - Math.max(front.bounds.left, back.bounds.left));
        const overlapHeight = Math.max(0, Math.min(front.bounds.top, back.bounds.top) - Math.max(front.bounds.bottom, back.bounds.bottom));
        // Keep the rear node detailed until only a small sliver remains
        // visible; this avoids hiding it while roughly a quarter is still
        // visible at the edge of the front node.
        if ((overlapWidth * overlapHeight) / backArea >= 0.85) {
          hidden.add(back.site.id);
          break;
        }
      }
    }
    return hidden;
  }, [camera, cameraRevision, displayedSites, focusSiteId, browsingNode, namespace, highlights]);
  const totalChildCount = useMemo(() => displayedSites.reduce((count, site) => count +
    site.floors.reduce((floorCount, floor) => floorCount + floor.rooms.length, 0), 0), [displayedSites]);
  const visibleChildCount = useMemo(() => displayedSites.reduce((count, site) => count +
    (occludedSites.has(site.id) ? 0 : site.floors.reduce((floorCount, floor) =>
      floorCount + floor.rooms.filter(room => !occludedChildren.has(room.id)).length, 0)), 0),
  [displayedSites, occludedChildren, occludedSites]);
  const occludedChildCount = totalChildCount - visibleChildCount;
  const namespaceNodeCount = highlightedNamespace ? sites.filter(site => site.pods !== undefined &&
    scopedNodeFloors(snapshot, site.id, inventory).some(floor => floor.namespace === highlightedNamespace)).length : 0;
  // Keep every site visible, but cap expensive detailed meshes for very large
  // previews. Selected, focused, highlighted, and nearby sites are promoted;
  // the remainder use lightweight marker geometry until they are interacted
  // with. This keeps the overview responsive for generated 1000-item data.
  const adaptiveLod = showChildPreviews && sites.length > 180;
  const compact = Boolean(sites.length > compactSiteThreshold && (!showChildPreviews || adaptiveLod));
  const lodLevels = useMemo(() => {
    const levels = new Map<string, 0 | 1 | 2 | 3>();
    if (!showChildPreviews) {
      for (const site of sites) levels.set(site.id, 0);
      return levels;
    }
    if (!adaptiveLod) {
      for (const site of sites) levels.set(site.id, 3);
      return levels;
    }
    const priority = new Set<string>([
      ...(browsingNode ? [browsingNode] : []),
      ...(focusSiteId ? [focusSiteId] : []),
      ...activeOwners,
      ...highlights.keys(),
    ]);
    const focusKey = `${focusSiteId ?? ''}|${focusNestedId ?? ''}|${selectedGroupId ?? ''}`;
    const focusChanged = lodFocusKey.current !== focusKey;
    lodFocusKey.current = focusKey;
    const focus = focusChanged && focusSiteId ? sites.find(site => site.id === focusSiteId) : undefined;
    const direction = new Vector3();
    camera.getWorldDirection(direction);
    const groundDistance = direction.y ? -camera.position.y / direction.y : 0;
    const viewCenterX = camera.position.x + direction.x * groundDistance;
    const viewCenterZ = camera.position.z + direction.z * groundDistance;
    const cameraX = focus?.x ?? viewCenterX;
    const cameraZ = focus?.z ?? viewCenterZ;
    const nearest = [...sites].sort((a, b) =>
      ((a.x - cameraX) ** 2 + (a.z - cameraZ) ** 2) - ((b.x - cameraX) ** 2 + (b.z - cameraZ) ** 2));
    nearest.slice(0, 400).forEach(site => levels.set(site.id, 1));
    nearest.slice(0, 72).forEach(site => levels.set(site.id, 2));
    nearest.slice(0, 36).forEach(site => levels.set(site.id, 3));
    for (const id of priority) levels.set(id, 3);
    return levels;
  }, [adaptiveLod, showChildPreviews, sites, browsingNode, focusSiteId, focusNestedId, selectedGroupId, activeOwners, highlights, cameraRevision, camera.position.x, camera.position.z]);
  // Keep all sites represented by a cheap marker; only their detailed child
  // geometry is subject to the adaptive budget below.
  const lodSites = displayedSites;
  const firstPersonSite = useMemo(() => {
    const direct = focusSiteId ? sites.find(site => site.id === focusSiteId) : undefined;
    if (direct) return direct;
    if (browsingNode) {
      const nodeSite = sites.find(site => site.id === browsingNode);
      if (nodeSite) return nodeSite;
    }
    if (!focusNestedId) return undefined;
    return sites.find(site => site.floors.some(floor => floor.namespace === focusNestedId ||
      floor.rooms.some(room => room.ownerId === focusNestedId || room.id === focusNestedId || room.pods.some(pod => pod.id === focusNestedId))));
  }, [browsingNode, focusNestedId, focusSiteId, sites]);
  const memberSite = hoveredGroupMemberId ? sites.find(site => site.id === hoveredGroupMemberId) : undefined;
  const memberGroup = hoveredGroupMemberId ? siteGroups.find(group => group.id === hoveredGroupMemberId) : undefined;
  const hoveredMember = memberSite ?? memberGroup;
  const [compactSites, detailedSites] = useMemo(() => {
    if (!compact) return [[], displayedSites];
    const markers: Site[] = [];
    const details: Site[] = [];
    for (const site of lodSites) {
      const detailLevel = lodLevels?.get(site.id) ?? 0;
      const detailed = detailLevel > 0 || site.id === browsingNode || site.id === focusSiteId || activeOwners.has(site.id) ||
        highlights.has(site.id) || site.namespace === namespace || site.floors.some(floor =>
          floor.rooms.some(room => room.pods.some(pod => highlights.has(pod.id))));
      (detailed ? details : markers).push(site);
    }
    return [markers, details];
  }, [compact, lodLevels, lodSites, browsingNode, focusSiteId, activeOwners, namespace, highlights]);
  const stepPage = useCallback((nodeId: string, direction: NamespaceDirection) => {
    setHoveredLabel(null);
    onStepFloor?.(nodeId, direction);
  }, [onStepFloor]);
  const browse = useCallback((nodeId: string) => {
    setHoveredLabel(null);
    onBrowseNode?.(nodeId);
  }, [onBrowseNode]);
  const keyboardPage = useCallback((direction: NamespaceDirection) => {
    if (onStepOwnerPods && focusSiteId) onStepOwnerPods(focusSiteId, direction);
    else if (onStepNamespaceChildren && focusSiteId) onStepNamespaceChildren(focusSiteId, direction);
    else if (onStepFloor && browsingNode) onStepFloor(browsingNode, direction);
  }, [onStepOwnerPods, onStepNamespaceChildren, onStepFloor, focusSiteId, browsingNode]);
  function pickSite(site: Site) {
    setHoveredLabel(null);
    if (site.resource?.kind === 'pod') onPod(site.resource.pod.id);
    else if (site.resource?.kind === 'ip' && site.resource.external) onPeer(site.resource.external.id);
    else if (site.owner) onOwner(site.id);
    else if (site.namespace) onNamespace(site.namespace);
    else if (site.external) onPeer(site.id);
    else onBrowseNode?.(site.id);
  }
  const padded = compact || siteGroups.length > 0;
  const depthScale = layout === 'resources' || padded ? 0.68 : 0.45;
  const zoom = Math.min(width / (mapWidth + (padded ? 0.24 : 0.1) * mapDepth + 4),
    height / (mapDepth * depthScale + (padded ? 0.18 * mapWidth : 0) + 10));
  // Keep the ground reference large enough for the actual topology bounds.
  // Large child pages (for example 1024 = a 32x32 grid) can make node
  // footprints wider than the old fixed 150-unit grid, which made nodes look
  // like they were overflowing the drawn ground plane.
  const gridSize = Math.max(150, mapWidth, mapDepth) + 16;
  const reverseRoutes = useMemo(() => new Map(routes.map(route => [`${route.source.id}\u0000${route.destination.id}`, route])), [routes]);
  const routeEndpointCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const route of routes) {
      counts.set(route.source.id, (counts.get(route.source.id) ?? 0) + 1);
      counts.set(route.destination.id, (counts.get(route.destination.id) ?? 0) + 1);
    }
    return counts;
  }, [routes]);
  const cableDetailLevel = (route: Route): 0 | 1 | 2 => {
    const highlightedByList = Boolean(hoveredFlowId && route.flows.some(flow => flow.id === hoveredFlowId));
    if (selectedRoute === route.id || hoveredRoute === route.id || highlightedByList) return 2;
    const midpoint = new Vector3().addVectors(new Vector3(...route.source.position), new Vector3(...route.destination.position)).multiplyScalar(0.5);
    // Orthographic zoom changes detail without moving the camera. Account for
    // it here so zooming into a filtered owner/resource view restores bundled
    // cable management instead of leaving routes as straight LOD lines.
    const distance = camera.position.distanceTo(midpoint) / Math.max(camera.zoom ?? 1, 0.1);
    const sceneScale = Math.max(mapWidth, mapDepth);
    const external = route.source.external || route.destination.external;
    // External routes have a distinctive overhead gateway shape. Keep that
    // routing stable through the normal viewing range and only collapse it to
    // a straight line once the whole cluster is genuinely distant.
    if (external) return distance > Math.max(420, sceneScale * 3.2) ? 0 : 2;
    if (distance > Math.max(300, sceneScale * 2)) return 0;
    if (distance > Math.max(150, sceneScale * 1.15)) return 1;
    return 2;
  };
  return (
    <>
      {showDebugStats && <Html fullscreen wrapperClass="scene-debug-stats-wrapper" className="scene-debug-stats" style={{ pointerEvents: 'none' }}>
        <div><strong>Render stats</strong></div>
        <div>FPS {performance.fps.toFixed(1)} · {performance.frameMs.toFixed(1)} ms</div>
        <div>Sites {sites.length} · routes {routes.length}</div>
        <div>Detailed {detailedSites.length} · markers {compactSites.length}</div>
        <div>Visible children {visibleChildCount} · occluded children {occludedChildCount} · nodes {occludedSites.size}</div>
        <div>Draw calls {renderer.info.render.calls} · triangles {renderer.info.render.triangles}</div>
        <div>Zoom {camera.zoom.toFixed(2)}</div>
        <div>GPU {gpuDiagnostics.webgl} · precision {gpuDiagnostics.precision}</div>
        <div>Max texture {gpuDiagnostics.maxTexture} · samples {gpuDiagnostics.maxSamples}</div>
        <div title={`${gpuDiagnostics.vendor} · ${gpuDiagnostics.renderer}`}>GPU vendor {gpuDiagnostics.vendor}</div>
        <div>Renderer {gpuDiagnostics.renderer}</div>
      </Html>}
      {cameraMode === 'overview' ? <OrthographicView zoom={zoom} centerZ={centerZ} compact={compact} focusRoute={focusRoute} focusRevision={focusRevision} onCameraChange={onCameraChange} onKeyboardPage={keyboardPage} onKeyboardHome={onKeyboardHome} onKeyboardEscape={onKeyboardEscape} onKeyboardHelp={onKeyboardHelp} onKeyboardDebug={onKeyboardDebug} onKeyboardCameraMode={onCameraMode}
        focusSite={sites.find(site => site.id === focusSiteId)} focusNestedId={focusNestedId} focusGroup={focusGroupId ? selectedGroup : undefined} /> :
        <FirstPersonView sites={sites} width={mapWidth} depth={mapDepth} centerZ={centerZ} targetSite={firstPersonSite} targetNestedId={focusNestedId}
          onKeyboardHome={onKeyboardHome} onKeyboardEscape={onKeyboardEscape} onKeyboardHelp={onKeyboardHelp} onKeyboardDebug={onKeyboardDebug} onKeyboardCameraMode={onCameraMode} />}
      {(onStepFloor || onStepNamespaceChildren || onStepOwnerPods || selectedGroup) && <SceneWheel sites={displayedSites} group={selectedGroup}
        onStep={onStepFloor ? stepPage : onStepNamespaceChildren} onStepOwner={onStepOwnerPods} onGroupScroll={onGroupScroll} />}
      <ambientLight intensity={1.55} />
      <directionalLight position={[-6, 10, 5]} intensity={1.8} />
      <gridHelper args={[gridSize, 100, '#2c4058', '#25364d']} position={[0, -0.12, centerZ]} />
      <ExternalGatewayPlatform sites={sites} />
      {boundaryZ !== null && (
        <mesh position={[0, -0.04, boundaryZ]}>
          <boxGeometry args={[mapWidth, 0.04, 0.12]} />
          <meshBasicMaterial color="#a27c53" />
        </mesh>
      )}
      {!!groupFilteredGroups.length && <SceneGroups groups={groupFilteredGroups} selectedId={selectedGroupId} onSelect={onGroup}
        onGroupHover={(id, over) => onHover(`group:${id}`, over)} />}
      {hoveredMember && <MemberHighlight member={hoveredMember} />}
      <CompactSites sites={compactSites} hoveredLabel={hoveredLabel?.key ?? null} highlightedNamespace={highlightedNamespace}
        onPick={pickSite} onHover={onHover} />
      {detailedSites.map(site => (
        <SiteMesh key={site.id} site={site} activeOwners={activeOwners} detailLevel={Math.max(lodLevels?.get(site.id) ?? 0,
          site.id === browsingNode || site.id === focusSiteId || activeOwners.has(site.id) || highlights.has(site.id) ? 3 : 0) as 0 | 1 | 2 | 3} showPods={(layout === 'owners' || (layout === 'namespaces' && childrenMode === 'all') || childrenMode === 'resources' || (layout === 'nodes' && (childrenMode === 'namespaces' || childrenMode === 'all'))) && Math.max(lodLevels?.get(site.id) ?? 0,
          site.id === browsingNode || site.id === focusSiteId || activeOwners.has(site.id) || highlights.has(site.id) ? 3 : 0) >= 3} hideFloorLabels={layout === 'nodes' && childrenMode !== 'namespaces' && childrenMode !== 'all'} selectedNamespaceId={selectedNamespaceId} hoveredNodeChildId={hoveredNodeChildId} childPageSize={childPageSize} showChildPreviews={showChildPreviews}
          hoveredLabel={hoveredLabel?.key ?? null} onHover={onHover}
          highlightedNamespace={highlightedNamespace} namespaceNodeCount={namespaceNodeCount}
          onOwner={onOwner} onNamespace={onNamespace} onPeer={onPeer} browsing={browsingNode === site.id} onBrowseNode={onBrowseNode ? browse : undefined}
          onStepFloor={onStepFloor ? stepPage : undefined} ownerPodPage={ownerPodPage} onStepOwnerPods={onStepOwnerPods}
          onStepNamespaceChildren={onStepNamespaceChildren} hoveredPodId={hoveredPodId} hoveredOwnerId={hoveredOwnerId}
          highlights={highlights} onPod={onPod} occludedChildren={occludedChildren} occludedSites={occludedSites} />
      ))}
      {routes.filter(route => !(route.source.id === route.destination.id && !route.source.external && !route.destination.external)).map((route, index) => (
        <FlowMesh key={route.id} flow={route}
          metric={metric} running={running} highlighted={selectedRoute === route.id}
          subdued={selectedRoute !== null && selectedRoute !== route.id}
          lane={selectedRoute === route.id ? 0 : index % 8} detailLevel={cableDetailLevel(route)} hovered={hoveredRoute === route.id}
          listHovered={Boolean(hoveredFlowId && route.flows.some(flow => flow.id === hoveredFlowId))}
          bidirectional={reverseRoutes.has(`${route.destination.id}\u0000${route.source.id}`)}
          sharedSource={(routeEndpointCounts.get(route.source.id) ?? 0) > 1}
          sharedDestination={(routeEndpointCounts.get(route.destination.id) ?? 0) > 1}
          directSource={Boolean(route.source.directCable || route.source.isPod)}
          directDestination={Boolean(route.destination.directCable || route.destination.isPod)}
          reverseRoute={reverseRoutes.get(`${route.destination.id}\u0000${route.source.id}`)}
          onHover={onRouteHover} onSelect={() => onRoute(route.id)} />
      ))}
    </>
  );
}

function MemberHighlight({ member }: { member: Site | SiteGroup }) {
  const isGroup = 'width' in member;
  const resource = isGroup ? undefined : member.resource;
  const height = isGroup ? 0.04 : (resource?.height ?? 0.74) + 0.07;
  const width = isGroup ? member.width : resource ? 1.79 : 6.2;
  const depth = isGroup ? member.depth : resource ? 1.44 : 4.64;
  return (
    <mesh position={[member.x, height / 2, member.z]} name="browser-member-highlight">
      <boxGeometry args={[width, height, depth]} />
      <meshBasicMaterial visible={false} />
      <Edges color="#89fff1" lineWidth={2} toneMapped={false} />
    </mesh>
  );
}

type CameraFraming = { target: Vector3; zoom: number };

function frameBounds(camera: OrthographicCamera, bounds: Box3, minZoom: number, maxZoom: number): CameraFraming {
  const size = bounds.getSize(new Vector3());
  const fit = 0.8 * Math.min((camera.right - camera.left) / size.x, (camera.top - camera.bottom) / size.y);
  return { target: bounds.getCenter(new Vector3()).applyQuaternion(camera.quaternion), zoom: MathUtils.clamp(fit, minZoom, maxZoom) };
}

function frameRoute(camera: OrthographicCamera, route: Route, minZoom: number, maxZoom: number): CameraFraming {
  const toView = camera.quaternion.clone().invert();
  const bounds = new Box3().setFromPoints(flowCurve(route, 0).getSpacedPoints(40).map(point => point.applyQuaternion(toView)));
  for (const endpoint of [route.source, route.destination]) {
    const center = new Vector3(...endpoint.position).applyQuaternion(toView);
    const padding = endpoint.isPod ? 0.8 : 3;
    bounds.expandByPoint(center.clone().addScalar(padding));
    bounds.expandByPoint(center.addScalar(-padding));
  }
  return frameBounds(camera, bounds, minZoom, maxZoom);
}

function frameGroup(camera: OrthographicCamera, group: SiteGroup, minZoom: number, maxZoom: number): CameraFraming {
  const toView = camera.quaternion.clone().invert();
  const bounds = new Box3();
  for (const x of [-group.width / 2, group.width / 2]) {
    for (const z of [-group.depth / 2, group.depth / 2]) {
      bounds.expandByPoint(new Vector3(group.x + x, -0.1, group.z + z).applyQuaternion(toView));
      bounds.expandByPoint(new Vector3(group.x + x, 1, group.z + z).applyQuaternion(toView));
    }
  }
  return frameBounds(camera, bounds, minZoom, maxZoom);
}

function frameSite(camera: OrthographicCamera, site: Site, nestedPosition: [number, number, number] | undefined,
  siteHeight: number, minZoom: number, maxZoom: number): CameraFraming {
  const toView = camera.quaternion.clone().invert();
  const center = nestedPosition ? new Vector3(...nestedPosition) : new Vector3(site.x, Math.max(siteHeight / 2, 0.4), site.z);
  // A nested item should be framed as a local cell. A parent selection must
  // instead include its full rendered floor/owner grid, especially for large
  // page sizes where the old fixed zoom clipped the selection.
  const fallbackChildren = site.owner?.pageSize ?? 9;
  const ownerGrid = Math.ceil(Math.sqrt(Math.max(1, fallbackChildren))) * 0.9 + 0.8;
  const width = nestedPosition ? 3.2 : Math.max(site.floorWidth ?? 0, site.floorDepth ?? 0, ownerGrid, 5.7);
  const depth = nestedPosition ? 3.2 : Math.max(site.floorDepth ?? 0, site.floorWidth ?? 0, ownerGrid, 5.7);
  const height = nestedPosition ? 1.8 : Math.max(siteHeight, 1.2);
  const bounds = new Box3();
  for (const x of [center.x - width / 2, center.x + width / 2]) {
    for (const y of [Math.max(0, center.y - height / 2), center.y + height / 2]) {
      for (const z of [center.z - depth / 2, center.z + depth / 2]) {
        bounds.expandByPoint(new Vector3(x, y, z).applyQuaternion(toView));
      }
    }
  }
  return frameBounds(camera, bounds, minZoom, maxZoom);
}

function OrthographicView({ zoom, centerZ, compact, focusRoute, focusSite, focusNestedId, focusGroup, focusRevision, onCameraChange, onKeyboardPage, onKeyboardHome, onKeyboardEscape, onKeyboardHelp, onKeyboardDebug, onKeyboardCameraMode }: {
  zoom: number; centerZ: number; compact: boolean; focusRoute?: Route; focusSite?: Site; focusNestedId?: string; focusGroup?: SiteGroup; focusRevision?: number; onCameraChange?: () => void; onKeyboardPage?: (direction: NamespaceDirection) => void; onKeyboardHome?: () => void; onKeyboardEscape?: () => void; onKeyboardHelp?: () => void; onKeyboardDebug?: () => void; onKeyboardCameraMode?: () => void;
}) {
  const camera = useThree(state => state.camera as OrthographicCamera);
  const { width, height } = useThree(state => state.size);
  const invalidate = useThree(state => state.invalidate);
  const controls = useRef<ElementRef<typeof OrbitControls>>(null);
  const heldKeys = useRef(new Set<string>());
  const wasFocused = useRef<boolean>();
  const lastFocusKey = useRef<string>();
  const lastFocusRevision = useRef<number>();
  const overviewTarget = useMemo<[number, number, number]>(() => [0, 1.5, centerZ], [centerZ]);
  const initialTarget = useRef(overviewTarget);
  const lastCenterZ = useRef(centerZ);
  const animation = useRef<{ from: CameraFraming; to: CameraFraming; elapsed: number } | null>(null);
  const minZoom = zoom * 0.55;
  // Focus framing should not depend on whether the overview is using compact
  // previews; selecting the same item must produce the same zoom.
  const maxZoom = Math.max(zoom * 3, Math.min(width / 11, height / 8));
  const siteX = focusSite?.x;
  const siteZ = focusSite?.z;
  const siteHeight = focusSite?.externalLevel ?? focusSite?.floors.at(-1)?.y ?? 0;
  const nestedFloor = focusNestedId && focusSite?.floors.find(floor => floor.namespace === focusNestedId);
  const nestedRoom = focusNestedId ? focusSite?.floors.flatMap(floor => floor.rooms).find(room => room.ownerId === focusNestedId || room.id === focusNestedId || room.pods.some(pod => pod.id === focusNestedId)) : undefined;
  const nestedPosition = nestedRoom?.position ?? (nestedFloor && focusSite ? [focusSite.x, nestedFloor.y + 0.3, focusSite.z] as [number, number, number] : undefined);
  const nestedRoomPosition = nestedRoom?.position;
  const focusKey = `${focusRoute?.id ?? ''}|${focusGroup?.id ?? ''}|${focusSite?.id ?? ''}|${focusNestedId ?? ''}`;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      // Camera shortcuts are global window listeners, so explicitly leave
      // focused filter/search controls alone. Typing `v`, movement letters,
      // or Ctrl+Space must never change the topology camera or debug state.
      if (isTypingTarget(event.target)) return;
      if (event.key.toLowerCase() === 'v') {
        event.preventDefault();
        onKeyboardCameraMode?.();
        return;
      }
      const orbit = controls.current;
      if (!orbit) return;
      if (event.key === 'Home') {
        event.preventDefault();
        onKeyboardHome?.();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onKeyboardEscape?.();
        return;
      }
      if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        onKeyboardHelp?.();
        return;
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        if (!onKeyboardPage) return;
        event.preventDefault();
        onKeyboardPage(event.key === 'PageUp' ? -1 : 1);
        return;
      }
      const action = movementAction(event);
      if (action) {
        event.preventDefault();
        if (event.ctrlKey) {
          heldKeys.current.add(`rotate:${action}`);
          return;
        }
        heldKeys.current.add(action);
        return;
      }
      if (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_') {
        event.preventDefault();
        camera.zoom = Math.max(minZoom, Math.min(maxZoom, camera.zoom * (event.key === '-' || event.key === '_' ? 0.85 : 1.18)));
        camera.updateProjectionMatrix();
        orbit.update();
        onCameraChange?.();
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      const action = movementAction(event);
      heldKeys.current.delete(action ?? event.key);
      heldKeys.current.delete(`rotate:${action ?? event.key}`);
    }
    function onBlur() { heldKeys.current.clear(); }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [camera, maxZoom, minZoom, onCameraChange, onKeyboardPage, onKeyboardHome, onKeyboardEscape, onKeyboardHelp, onKeyboardDebug, onKeyboardCameraMode]);

  useFrame((_, delta) => {
    const orbit = controls.current;
    const keys = heldKeys.current;
    if (!orbit || !keys.size) return;
    const rotateKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'forward', 'back', 'left', 'right'].filter(key => keys.has(`rotate:${key}`));
    if (rotateKeys.length) {
      const angle = Math.PI * Math.min(delta, 0.05) * 0.55;
      const axis = new Vector3(0, 1, 0);
      const target = orbit.target.clone();
      const offset = camera.position.clone().sub(target);
      if (keys.has('rotate:ArrowLeft') || keys.has('rotate:left') || keys.has('rotate:ArrowRight') || keys.has('rotate:right')) {
        const signed = keys.has('rotate:ArrowLeft') || keys.has('rotate:left') ? angle : -angle;
        offset.applyAxisAngle(axis, signed);
        camera.up.applyAxisAngle(axis, signed);
      }
      if (keys.has('rotate:ArrowUp') || keys.has('rotate:forward') || keys.has('rotate:ArrowDown') || keys.has('rotate:back')) {
        const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
        const signed = keys.has('rotate:ArrowUp') || keys.has('rotate:forward') ? angle : -angle;
        offset.applyAxisAngle(right, signed);
        camera.up.applyAxisAngle(right, signed);
      }
      camera.position.copy(target).add(offset);
      orbit.update();
      onCameraChange?.();
    }
    const amount = 3.2 * Math.min(delta, 0.05) * 60 / Math.max(camera.zoom, 0.1);
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
    const forward = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).setY(0).normalize();
    const move = new Vector3();
    if (keys.has('ArrowLeft') || keys.has('left')) move.addScaledVector(right, -amount);
    if (keys.has('ArrowRight') || keys.has('right')) move.addScaledVector(right, amount);
    if (keys.has('ArrowUp') || keys.has('forward')) move.addScaledVector(forward, amount);
    if (keys.has('ArrowDown') || keys.has('back')) move.addScaledVector(forward, -amount);
    if (!move.lengthSq()) return;
    camera.position.add(move);
    orbit.target.add(move);
    orbit.update();
    onCameraChange?.();
  });

  const applyFraming = useCallback((target: Vector3, nextZoom: number) => {
    const orbit = controls.current;
    if (!orbit) return;
    camera.position.add(target).sub(orbit.target);
    orbit.target.copy(target);
    camera.zoom = nextZoom;
    camera.updateProjectionMatrix();
    orbit.update();
  }, [camera]);

  useLayoutEffect(() => {
    const orbit = controls.current;
    if (!orbit) return;
    const hadFocus = wasFocused.current;
    const focused = Boolean(focusRoute || focusGroup || siteX !== undefined);
    const focusChanged = lastFocusKey.current !== focusKey || lastFocusRevision.current !== focusRevision;
    lastFocusKey.current = focusKey;
    lastFocusRevision.current = focusRevision;
    wasFocused.current = focused;
    const movedCenter = lastCenterZ.current !== centerZ;
    lastCenterZ.current = centerZ;
    animation.current = null;
    if (hadFocus === undefined || (!focused && !hadFocus)) {
      if (movedCenter) applyFraming(new Vector3(...overviewTarget), zoom);
      else {
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
        orbit.update();
      }
    }
    if (!focused && !hadFocus) return;

    const to = focusRoute ? frameRoute(camera, focusRoute, minZoom, maxZoom) :
      focusGroup ? frameGroup(camera, focusGroup, minZoom, maxZoom) : siteX !== undefined && siteZ !== undefined && focusSite ?
        frameSite(camera, focusSite, nestedRoomPosition, siteHeight, minZoom, maxZoom) :
        { target: new Vector3(...overviewTarget), zoom };
    if (!focusChanged && focused) {
      // Filtering can move/repack the selected item. Keep the camera framed
      // on the same item, but do not replay the selection flight animation.
      applyFraming(to.target, to.zoom);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      applyFraming(to.target, to.zoom);
    } else {
      animation.current = { from: { target: orbit.target.clone(), zoom: camera.zoom }, to, elapsed: 0 };
    }
    invalidate();
  }, [focusRoute, focusGroup, focusRevision, focusKey, siteX, siteZ, siteHeight, nestedPosition?.[0], nestedPosition?.[1], nestedPosition?.[2], overviewTarget, centerZ, zoom, minZoom, maxZoom,
    camera, width, height, applyFraming, invalidate]);

  useFrame((_, delta) => {
    const flight = animation.current;
    if (!flight) return;
    flight.elapsed += Math.min(delta, 0.05);
    const progress = Math.min(1, flight.elapsed / 0.4);
    const weight = 1 - (1 - progress) ** 3;
    applyFraming(flight.from.target.clone().lerp(flight.to.target, weight), MathUtils.lerp(flight.from.zoom, flight.to.zoom, weight));
    if (progress < 1) invalidate();
    else animation.current = null;
  });

  return <OrbitControls ref={controls} target={initialTarget.current} enableDamping minZoom={minZoom} maxZoom={maxZoom} onChange={onCameraChange}
    zoomSpeed={compact ? 1.7 : 1}
    minPolarAngle={0.23} maxPolarAngle={Math.PI / 2 - 0.08} onStart={() => { animation.current = null; }} />;
}

function FirstPersonView({ sites, width, depth, centerZ, targetSite, targetNestedId, onKeyboardHome, onKeyboardEscape, onKeyboardHelp, onKeyboardDebug, onKeyboardCameraMode }: {
  sites: Site[]; width: number; depth: number; centerZ: number; targetSite?: Site; targetNestedId?: string;
  onKeyboardHome?: () => void; onKeyboardEscape?: () => void; onKeyboardHelp?: () => void;
  onKeyboardDebug?: () => void; onKeyboardCameraMode?: () => void;
}) {
  const camera = useThree(state => state.camera as any);
  const controls = useRef<any>(null);
  const heldKeys = useRef(new Set<string>());
  const initialized = useRef(false);
  const walkPhase = useRef(0);
  const bobOffset = useRef(new Vector3());
  const targetPosition = useMemo(() => {
    if (!targetSite) return undefined;
    const nestedFloor = targetNestedId ? targetSite.floors.find(floor => floor.namespace === targetNestedId) : undefined;
    const nestedRoom = targetNestedId ? targetSite.floors.flatMap(floor => floor.rooms).find(room => room.ownerId === targetNestedId ||
      room.id === targetNestedId || room.pods.some(pod => pod.id === targetNestedId)) : undefined;
    const [x, y, z] = nestedRoom?.position ?? (nestedFloor ? [targetSite.x, nestedFloor.y + 0.3, targetSite.z] as [number, number, number] : [targetSite.x, 1.3, targetSite.z]);
    return new Vector3(x, targetSite.externalLevel ?? Math.max(1.1, Math.min(y, 2.4)), z);
  }, [targetNestedId, targetSite]);
  const obstacles = useMemo(() => sites.filter(site => site.pods !== undefined && !site.external).map(site => ({
    left: site.x - (site.floorWidth ?? 5.7) / 2 - 0.65,
    right: site.x + (site.floorWidth ?? 5.7) / 2 + 0.65,
    back: site.z - (site.floorDepth ?? 4.1) / 2 - 0.65,
    front: site.z + (site.floorDepth ?? 4.1) / 2 + 0.65,
  })), [sites]);

  useLayoutEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const target = targetPosition ?? new Vector3(0, 1.7, centerZ);
    // Keep the selected label centered in front of the camera. The topology's
    // front is the positive-Z side, so do not use a radial cluster offset
    // (which would put labels near the sides at an angle).
    const candidates = targetPosition ? [
      [target.x, target.z + 8], [target.x, target.z + 12], [target.x, target.z + 16], [target.x, target.z + 24],
      [target.x + 8, target.z + 8], [target.x - 8, target.z + 8], [target.x + 12, target.z + 12], [target.x - 12, target.z + 12],
    ] : [[0, centerZ + depth / 2 + 10]];
    const clear = (x: number, z: number) => !obstacles.some(obstacle =>
      x > obstacle.left && x < obstacle.right && z > obstacle.back && z < obstacle.front);
    const spawn = candidates.find(([x, z]) => clear(x, z)) ?? candidates[candidates.length - 1];
    camera.position.set(spawn[0], 1.7, spawn[1]);
    camera.position.y = 1.7;
    camera.lookAt(target.x, 1.55, target.z);
    camera.updateProjectionMatrix();
  }, [camera, centerZ, depth, obstacles, targetPosition]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return;
      if (event.key.toLowerCase() === 'v') {
        event.preventDefault(); onKeyboardCameraMode?.(); return;
      }
      if (event.key === 'Escape') {
        event.preventDefault(); controls.current?.unlock?.(); onKeyboardEscape?.(); onKeyboardCameraMode?.(); return;
      }
      if (event.key === 'Home') { event.preventDefault(); onKeyboardHome?.(); return; }
      if (event.key === '?' || (event.key === '/' && event.shiftKey)) { event.preventDefault(); onKeyboardHelp?.(); return; }
      const action = movementAction(event);
      if (action) {
        event.preventDefault(); heldKeys.current.add(event.ctrlKey ? `rotate:${action}` : action);
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      const action = movementAction(event);
      heldKeys.current.delete(action ?? event.key);
      heldKeys.current.delete(`rotate:${action ?? event.key}`);
    }
    function onBlur() { heldKeys.current.clear(); }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [onKeyboardCameraMode, onKeyboardDebug, onKeyboardHelp, onKeyboardHome]);

  useFrame((_, delta) => {
    const keys = heldKeys.current;
    // Remove the previous frame's bob before applying movement. This keeps
    // the walking animation purely visual and prevents it from accumulating
    // into the camera's actual position.
    camera.position.sub(bobOffset.current);
    bobOffset.current.set(0, 0, 0);
    camera.position.y = 1.7;
    if (!keys.size) return;
    const amount = Math.min(delta, 0.05) * 8;
    if (keys.has('rotate:ArrowLeft') || keys.has('rotate:left')) camera.rotation.y += amount * 0.55;
    if (keys.has('rotate:ArrowRight') || keys.has('rotate:right')) camera.rotation.y -= amount * 0.55;
    if (keys.has('rotate:ArrowUp') || keys.has('rotate:forward')) camera.rotation.x = Math.max(-1.25, camera.rotation.x + amount * 0.45);
    if (keys.has('rotate:ArrowDown') || keys.has('rotate:back')) camera.rotation.x = Math.min(1.25, camera.rotation.x - amount * 0.45);
    const direction = new Vector3();
    camera.getWorldDirection(direction);
    direction.y = 0;
    if (direction.lengthSq() < 1e-6) return;
    direction.normalize();
    const right = new Vector3(-direction.z, 0, direction.x);
    const move = new Vector3();
    if (keys.has('ArrowUp') || keys.has('forward')) move.addScaledVector(direction, amount);
    if (keys.has('ArrowDown') || keys.has('back')) move.addScaledVector(direction, -amount);
    if (keys.has('ArrowLeft') || keys.has('left')) move.addScaledVector(right, -amount);
    if (keys.has('ArrowRight') || keys.has('right')) move.addScaledVector(right, amount);
    if (!move.lengthSq()) return;
    const nextX = MathUtils.clamp(camera.position.x + move.x, -width / 2 - 8, width / 2 + 8);
    const nextZ = MathUtils.clamp(camera.position.z + move.z, centerZ - depth / 2 - 8, centerZ + depth / 2 + 8);
    const blocked = obstacles.some(obstacle => nextX > obstacle.left && nextX < obstacle.right && nextZ > obstacle.back && nextZ < obstacle.front);
    if (!blocked) {
      camera.position.x = nextX;
      camera.position.z = nextZ;
    }
    if (blocked) return;

    // A restrained head-bob makes keyboard/trackpad walking feel grounded
    // without obscuring labels. It scales with the actual movement and is
    // applied only after a successful step, so blocked movement stays still.
    walkPhase.current = (walkPhase.current + Math.min(delta, 0.05) * 10) % (Math.PI * 2);
    const stepIntensity = Math.min(1, move.length() / 0.22);
    const bobSide = Math.sin(walkPhase.current * 0.5) * 0.014 * stepIntensity;
    const bobUp = Math.abs(Math.sin(walkPhase.current)) * 0.035 * stepIntensity;
    bobOffset.current.set(right.x * bobSide, bobUp, right.z * bobSide);
    camera.position.add(bobOffset.current);
  });

  return <>
    <PointerLockControls ref={controls} />
  </>;
}

type SceneProps = {
  snapshot: Topology;
  inventory?: FilteredInventory;
  layout: Layout;
  sites: Site[];
  siteGroups: SiteGroup[];
  routes: Route[];
  width: number;
  depth: number;
  centerZ: number;
  boundaryZ: number | null;
  metric: Metric;
  running: boolean;
  namespace: string;
  activeOwners: Set<string>;
  selectedRoute: string | null;
  focusRoute?: Route;
  focusSiteId?: string;
  focusNestedId?: string;
  focusGroupId?: string;
  focusRevision?: number;
  viewRevision: number;
  onOwner: (id: string, parentId?: string) => void;
  onPeer: (id: string) => void;
  highlights: EndpointHighlights;
  onPod: (id: string, parentId?: string) => void;
  onRoute: (id: string) => void;
  onNamespace: (id: string, sourceId?: string) => void;
  selectedGroupId?: string;
  visibleGroupMemberIds?: Set<string>;
  onGroup: (id: string) => void;
  onGroupScroll: (delta: number) => boolean;
  hoveredGroupMemberId?: string;
  hoveredNodeNamespace?: string;
  browsingNode?: string;
  onBrowseNode?: (id: string) => void;
  onStepFloor?: (id: string, direction: NamespaceDirection) => void;
  onStepNamespaceChildren?: (id: string, direction: NamespaceDirection) => void;
  ownerPodPage?: { ownerId: string; index: number };
  onStepOwnerPods?: (id: string, direction: NamespaceDirection) => void;
  hoveredPodId?: string;
  hoveredOwnerId?: string;
  selectedNamespaceId?: string;
  childrenMode?: ChildMode;
  namespacePageSize?: number;
  childPageSize?: number;
  hoveredNodeChildId?: string;
  showChildPreviews?: boolean;
  onKeyboardHome?: () => void;
  onKeyboardEscape?: () => void;
  onKeyboardHelp?: () => void;
  onKeyboardDebug?: () => void;
  showDebugStats?: boolean;
  cameraMode?: 'overview' | 'first-person';
  onCameraMode?: () => void;
  hoveredFlowId?: string;
};

class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean; error?: string }> {
  state: { failed: boolean; error?: string } = { failed: false };

  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error: error instanceof Error ? `${error.message}${error.stack ? `\n${error.stack}` : ''}` : String(error) };
  }

  componentDidCatch(error: unknown) {
    // Keep the fallback useful in embedded hosts where browser console access
    // is inconvenient (Headlamp, console plugins, and iframes).
    console.error('Topology 3D scene failed to initialize', error);
  }

  render() {
    if (this.state.failed) {
      return <div className="scene-fallback">
        <strong>3D rendering is unavailable</strong>
        <span>The traffic list is still available.</span>
        {this.state.error && <small>{this.state.error}</small>}
      </div>;
    }
    return this.props.children;
  }
}

function SceneFallback() {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
  const webgl = Boolean(canvas?.getContext('webgl2') || canvas?.getContext('webgl'));
  return <div className="scene-fallback">
    <strong>3D rendering is unavailable</strong>
    <span>The traffic list is still available.</span>
    <small>{webgl ? 'The browser supports WebGL, but the scene failed to initialize.' : 'WebGL is unavailable in this browser context. Enable hardware acceleration and allow WebGL for this page.'}</small>
  </div>;
}

export function Scene(props: SceneProps) {
  // Keep the debug shortcut outside the camera-mode components. Pointer-lock
  // and first-person controls can otherwise consume the key event before the
  // mode-specific handler sees it. A single window listener also avoids the
  // overview/first-person handlers toggling the state twice on mode changes.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return;
      if (event.ctrlKey && (event.code === 'Space' || event.key === ' ')) {
        event.preventDefault();
        props.onKeyboardDebug?.();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [props.onKeyboardDebug]);
  // Frame from the currently built map, not the full snapshot. A namespace
  // filter can reduce the visible map to a handful of sites while the
  // cluster still contains hundreds of owners/pods; using the snapshot count
  // here left the camera physically far away and forced routes into their
  // straight-line LOD (or out of view entirely).
  const distanceScale = Math.max(1, Math.hypot(props.width, props.depth) / 110);
  return (
    <SceneBoundary>
      <Canvas key={`${props.layout}-${props.namespace}-${props.viewRevision}-${props.cameraMode ?? 'overview'}`} orthographic={props.cameraMode !== 'first-person'} events={topologyEvents}
        aria-label="Interactive 3D cluster topology"
        // Do not reject software WebGL contexts. Headlamp can run inside
        // hardened browser profiles where the GPU is blocklisted even though
        // WebGL itself is available.
        gl={{ antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false }}
        camera={props.cameraMode === 'first-person'
          ? { position: [0, 1.7, props.centerZ + props.depth / 2 + 10], fov: 68, near: 0.1, far: Math.max(180, props.depth * 4) }
          : { position: [12 * distanceScale, 1.5 + 44.5 * distanceScale, props.centerZ + 55 * distanceScale], near: 0.1, far: 140 * distanceScale }}
        dpr={[1, 1.5]} frameloop={props.running ? 'always' : 'demand'}
        fallback={<SceneFallback />}>
        <color attach="background" args={['#101c2e']} />
        {distanceScale === 1 && <fog attach="fog" args={['#101c2e', 70, 125]} />}
        <World {...props} />
      </Canvas>
    </SceneBoundary>
  );
}
