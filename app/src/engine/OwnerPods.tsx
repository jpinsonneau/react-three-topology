import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { Color, InstancedMesh, Matrix4 } from 'three';
import { endpointColors, layoutPods, ownerPodsPerPage } from './pod-layout';
import { categoricalColor, podPalette } from '../models/palettes';
import type { EndpointHighlights } from './pod-layout';
import type { Pod } from '../models/topology';
import { SceneLabel } from './SceneLabel';

export function OwnerPods({ pods, color, active, compact = false, highlights, hoveredLabel, onHover, onPod, page, pageSize: requestedPageSize, externallyHoveredPodId }: {
  pods: Pod[]; color: string; active: boolean; compact?: boolean; highlights: EndpointHighlights;
  hoveredLabel: string | null; onHover: (key: string, hovered: boolean) => void; onPod: (id: string) => void;
  page?: number; pageSize?: number; externallyHoveredPodId?: string;
}) {
  const pageSize = compact ? 6 : requestedPageSize ?? ownerPodsPerPage;
  const visiblePods = page === undefined ? pods : pods.slice(page * pageSize, (page + 1) * pageSize);
  const { width, depth, wall, wallHeight, podHeight, stepX, stepZ, entries } = useMemo(
    () => layoutPods(visiblePods, compact, highlights, pageSize), [visiblePods, compact, highlights, pageSize],
  );
  const mesh = useRef<InstancedMesh>(null);
  const targets = useRef<InstancedMesh>(null);
  const haloRadius = stepZ * (compact ? 0.85 : 0.48);
  const hovered = entries.find(({ pod }) => hoveredLabel === `pod:${pod.id}` || externallyHoveredPodId === pod.id);

  useLayoutEffect(() => {
    const instances = mesh.current;
    const hitAreas = targets.current;
    if (!instances || !hitAreas) return;
    const matrix = new Matrix4();
    entries.forEach(({ x, y, z }, index) => {
      instances.setMatrixAt(index, matrix.makeTranslation(x, y, z));
      hitAreas.setMatrixAt(index, matrix);
    });
    for (const batch of [instances, hitAreas]) {
      batch.instanceMatrix.needsUpdate = true;
      batch.computeBoundingSphere();
    }
  }, [entries, active]);

  useLayoutEffect(() => {
    const instances = mesh.current;
    if (!instances) return;
    const hoverColor = new Color('#68efd9');
    const highlighted = new Color();
    entries.forEach((entry, index) => {
      const { pod } = entry;
      const role = highlights.get(pod.id);
      instances.setColorAt(index, role ? highlighted.set(endpointColors[role]) : entry === hovered ? hoverColor : new Color(categoricalColor(pod.id, podPalette)));
    });
    if (instances.instanceColor) instances.instanceColor.needsUpdate = true;
  }, [entries, active, highlights, hovered]);

  function hoverPod(event: ThreeEvent<PointerEvent>, over: boolean) {
    const entry = event.instanceId === undefined ? undefined : entries[event.instanceId];
    if (!entry) return;
    if (over) event.stopPropagation();
    onHover(`pod:${entry.pod.id}`, over);
  }

  return (
    <group>
      <mesh>
        <boxGeometry args={[width, wall, depth]} />
        <meshStandardMaterial color={active ? color : '#1b344b'} emissive={active ? color : '#102638'} emissiveIntensity={active ? 0.55 : 0.2} />
      </mesh>
      {[-1, 1].map(side => (
        <mesh key={side} position={[side * (width - wall) / 2, wallHeight / 2, 0]}>
          <boxGeometry args={[wall, wallHeight, depth]} />
          <meshBasicMaterial color={color} />
        </mesh>
      ))}
      <mesh position={[0, wallHeight / 2, -(depth - wall) / 2]}>
        <boxGeometry args={[width, wallHeight, wall]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {entries.length > 0 && (
        <group onPointerOver={event => hoverPod(event, true)} onPointerOut={event => hoverPod(event, false)}
          onClick={event => {
            const entry = event.instanceId === undefined ? undefined : entries[event.instanceId];
            if (!entry) return;
            event.stopPropagation();
            if (event.delta <= 4) onPod(entry.pod.id);
          }}>
          <instancedMesh ref={mesh} args={[undefined, undefined, entries.length]} userData={{ pickPriority: active ? 1 : 0 }}>
            <boxGeometry args={[stepX * (active ? 0.78 : 0.65), podHeight, stepZ * (active ? 0.75 : 0.62)]} />
            <meshStandardMaterial emissive="#358195" emissiveIntensity={0.35} />
          </instancedMesh>
          <instancedMesh ref={targets} args={[undefined, undefined, entries.length]} visible={false}>
            <boxGeometry args={[stepX * 0.96, podHeight * 1.12, stepZ * 0.96]} />
          </instancedMesh>
        </group>
      )}
      {hovered && highlights.get(hovered.pod.id) !== 'selected' && <SceneLabel position={[hovered.x, hovered.y + podHeight / 2, hovered.z]} name={hovered.pod.name}
        visible={false} hovered screenSpace />}
      {entries.map(({ pod, x, y, z }) => {
        const role = highlights.get(pod.id);
        return role && role !== 'selected' && (
          <mesh key={pod.id} position={[x, y + podHeight / 2 + 0.045, z]} rotation={[-Math.PI / 2, 0, 0]}
            renderOrder={2} raycast={() => undefined}>
            <ringGeometry args={[haloRadius * 0.52, haloRadius, 24]} />
            <meshBasicMaterial color={endpointColors[role]} transparent depthTest={false} depthWrite={false} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}
