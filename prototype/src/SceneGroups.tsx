import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Color, InstancedMesh, Matrix4, OrthographicCamera, Vector3 } from 'three';
import { SceneLabel } from './SceneLabel';
import type { Position } from './map';
import type { SiteGroup } from './site-groups';

type GroupHover = { group: SiteGroup; position: Position };
type HoverGroup = (group: SiteGroup, event?: ThreeEvent<PointerEvent>) => void;
type PickGroup = (group: SiteGroup, event: ThreeEvent<MouseEvent>) => void;

function GroupTiles({ groups, containers, selectedId, onHover, onPick }: {
  groups: SiteGroup[]; containers?: boolean; selectedId?: string; onHover: HoverGroup; onPick: PickGroup;
}) {
  const tiles = useRef<InstancedMesh>(null);
  const y = containers ? -0.09 : -0.05;
  useLayoutEffect(() => {
    const mesh = tiles.current;
    if (!mesh) return;
    const matrix = new Matrix4();
    const color = new Color();
    groups.forEach((group, index) => {
      matrix.makeScale(group.width, 0.01, group.depth).setPosition(group.x, y, group.z);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, color.set(group.color).multiplyScalar(group.id === selectedId ? 2.2 : 1));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [groups, selectedId, y]);

  const borders = useMemo(() => new Float32Array(groups.flatMap(({ x, z, width, depth }) => {
    const left = x - width / 2;
    const right = x + width / 2;
    const back = z - depth / 2;
    const front = z + depth / 2;
    const height = y + 0.01;
    return [left, height, back, right, height, back, right, height, back, right, height, front,
      right, height, front, left, height, front, left, height, front, left, height, back];
  })), [groups, y]);
  if (!groups.length) return null;

  return (
    <>
      <instancedMesh ref={tiles} args={[undefined, undefined, groups.length]} name={containers ? 'namespace-containers' : 'group-tiles'}
        userData={{ pickPriority: containers ? -5 : -4 }} renderOrder={containers ? -3 : -2}
        onPointerOver={event => {
          if (event.instanceId !== undefined) onHover(groups[event.instanceId], event);
        }}
        onPointerOut={event => {
          if (event.instanceId !== undefined) onHover(groups[event.instanceId]);
        }}
        onClick={event => {
          if (event.instanceId !== undefined) onPick(groups[event.instanceId], event);
        }}>
        <boxGeometry />
        <meshBasicMaterial transparent opacity={containers ? 0.15 : 0.21} depthWrite={false} toneMapped={false} />
      </instancedMesh>
      <lineSegments renderOrder={-1}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[borders, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color={containers ? '#a7c9e8' : '#96b6d4'} transparent opacity={containers ? 0.85 : 0.52}
          depthWrite={false} toneMapped={false} />
      </lineSegments>
    </>
  );
}

function labelPosition(group: SiteGroup): Position {
  return [group.x, 0.22, group.z + group.depth / 2 - (group.kind ? 0.65 : 1.5)];
}

const labelScale = (group: SiteGroup) => group.kind ? 1.85 : 5.8;

function groupDetails(group: SiteGroup) {
  return [group.kind ? `${group.kind} · ${group.namespace}` : group.category ?? 'Namespace',
    `${group.count} ${group.countUnit}${group.count === 1 ? '' : 's'}`, 'Click to browse'];
}

export function SceneGroups({ groups, selectedId, onSelect, onGroupHover }: {
  groups: SiteGroup[]; selectedId?: string; onSelect: (id: string) => void; onGroupHover: (id: string, over: boolean) => void;
}) {
  const [hovered, setHovered] = useState<GroupHover>();
  const [labels, setLabels] = useState<SiteGroup[]>([]);
  const projected = useRef(new Vector3());
  const containers = useMemo(() => groups.filter(group => group.containsOwners), [groups]);
  const leaves = useMemo(() => groups.filter(group => !group.containsOwners), [groups]);
  const candidates = useMemo(() => groups.filter(group => group.width > (group.name.length * 0.36 + 0.7) * labelScale(group)), [groups]);
  const active = hovered && groups.includes(hovered.group) ? hovered : undefined;

  useFrame(({ camera, size }) => {
    const view = camera as OrthographicCamera;
    const pixelsPerUnit = size.width * view.zoom / (view.right - view.left);
    const visible = candidates.filter(group => {
      if (pixelsPerUnit < (group.kind ? 9 : 2.7)) return false;
      const point = projected.current.set(...labelPosition(group)).project(camera);
      return Math.abs(point.x) < 0.94 && Math.abs(point.y) < 0.94 && Math.abs(point.z) < 1;
    });
    if (labels.length !== visible.length || labels.some((group, index) => group !== visible[index])) setLabels(visible);
  });

  function onHover(group: SiteGroup, event?: ThreeEvent<PointerEvent>) {
    if (event) {
      event.stopPropagation();
      setHovered({ group, position: [event.point.x, 0, event.point.z] });
    } else {
      setHovered(current => current?.group === group ? undefined : current);
    }
    onGroupHover(group.id, Boolean(event));
  }

  function onPick(group: SiteGroup, event: ThreeEvent<MouseEvent>) {
    if (event.delta > 4) return;
    event.stopPropagation();
    onSelect(group.id);
  }

  return (
    <>
      <GroupTiles groups={containers} containers selectedId={selectedId} onHover={onHover} onPick={onPick} />
      <GroupTiles groups={leaves} selectedId={selectedId} onHover={onHover} onPick={onPick} />
      {labels.map(group => <SceneLabel key={group.id} position={labelPosition(group)} name={group.name}
        color={group.color} scale={labelScale(group)} hovered={active?.group === group} replaceOnHover screenSpace
        details={active?.group === group ? groupDetails(group) : undefined}
        userData={{ pickPriority: group.containsOwners ? -5 : -4 }}
        onPointerOver={event => onHover(group, event)} onPointerOut={() => onHover(group)} onClick={event => onPick(group, event)} />)}
      {active && !labels.includes(active.group) && <SceneLabel position={active.position} name={active.group.name} color={active.group.color}
        details={groupDetails(active.group)} visible={false} hovered screenSpace />}
    </>
  );
}
