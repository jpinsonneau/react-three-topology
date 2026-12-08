import { useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { Box3, Raycaster, Vector2, Vector3 } from 'three';
import { namespaceArrowTarget } from './map';
import type { NamespaceDirection, Site } from './map';
import type { SiteGroup } from './site-groups';
import { ownerPodsPerPage } from './pod-layout';

type SceneWheelProps = {
  sites: Site[];
  group?: SiteGroup;
  onStep?: (nodeId: string, direction: NamespaceDirection) => void;
  onStepOwner?: (ownerId: string, direction: NamespaceDirection) => void;
  onGroupScroll: (delta: number) => boolean;
};

export function SceneWheel({ sites, group, onStep, onStepOwner, onGroupScroll }: SceneWheelProps) {
  const camera = useThree(state => state.camera);
  const canvas = useThree(state => state.gl.domElement);
  const scene = useThree(state => state.scene);
  const gesture = useRef<{ nodeId: string; time: number; direction: number; delta: number; steppedAt: number }>();
  const towers = useMemo(() => sites.filter(site => site.pods !== undefined || site.namespacePage).map(site => {
    // Include the gaps between floors and the label at the front of the tower.
    // Child grids grow with the selected page size, so fixed bounds can stop
    // capturing wheel events before the final page is reached.
    const width = Math.max(6.1, site.floorWidth ?? 6.1);
    const depth = Math.max(5.1, site.floorDepth ?? 5.1);
    const bounds = new Box3(
      new Vector3(site.x - width / 2, -0.25, site.z - depth / 2),
      new Vector3(site.x + width / 2, (site.floors.at(-1)?.y ?? 0.13) + 0.24, site.z + depth / 2 + 0.65),
    );
    return { id: site.id, bounds, canPage: Boolean(site.namespacePage) };
  }), [sites]);
  const groupBounds = useMemo(() => group && new Box3(
    new Vector3(group.x - group.width / 2, -0.1, group.z - group.depth / 2),
    new Vector3(group.x + group.width / 2, 1, group.z + group.depth / 2),
  ), [group]);
  const owners = useMemo(() => sites.filter(site => site.owner && site.owner.pods.length > ownerPodsPerPage).map(site => ({
    id: site.id,
    bounds: new Box3(new Vector3(site.x - 3.05, -0.25, site.z - 2.25),
      new Vector3(site.x + 3.05, 1.1, site.z + 2.88)),
  })), [sites]);

  useEffect(() => {
    const raycaster = new Raycaster();
    const pointer = new Vector2();
    const hit = new Vector3();

    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
      raycaster.setFromCamera(pointer, camera);
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 120 : 1);
      if (groupBounds && raycaster.ray.intersectsBox(groupBounds) && onGroupScroll(delta)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      if (onStepOwner) {
        const ownerArrow = raycaster.intersectObjects(scene.getObjectsByProperty('name', 'owner-page-arrow'), false)[0];
        let closestOwner = ownerArrow && owners.find(owner => owner.id === ownerArrow.object.userData.ownerId);
        let ownerDistance = ownerArrow ? ownerArrow.distance ** 2 : Infinity;
        for (const owner of owners) {
          if (!raycaster.ray.intersectBox(owner.bounds, hit)) continue;
          const candidate = raycaster.ray.origin.distanceToSquared(hit);
          if (candidate < ownerDistance) {
            ownerDistance = candidate;
            closestOwner = owner;
          }
        }
        if (closestOwner) {
          event.preventDefault();
          event.stopImmediatePropagation();
          const direction = event.deltaY < 0 ? -1 : 1;
          const time = event.timeStamp;
          let current = gesture.current;
          const gestureId = `owner:${closestOwner.id}`;
          if (!current || current.nodeId !== gestureId || current.direction !== direction || time - current.time > 180) {
            current = { nodeId: gestureId, time, direction, delta: 0, steppedAt: -Infinity };
            gesture.current = current;
          }
          current.time = time;
          current.delta += Math.abs(delta);
          if (current.delta >= 40 && time - current.steppedAt >= 120) {
            current.delta = 0;
            current.steppedAt = time;
            onStepOwner(closestOwner.id, direction);
          }
          return;
        }
      }
      if (!onStep) return;

      const arrow = raycaster.intersectObjects(scene.getObjectsByProperty('name', namespaceArrowTarget), false)[0];
      let closest = arrow && towers.find(tower => tower.id === arrow.object.userData.nodeId);
      let distance = arrow ? arrow.distance ** 2 : Infinity;
      for (const tower of towers) {
        if (!raycaster.ray.intersectBox(tower.bounds, hit)) continue;
        const candidate = raycaster.ray.origin.distanceToSquared(hit);
        if (candidate < distance) {
          distance = candidate;
          closest = tower;
        }
      }
      if (!closest?.canPage) {
        gesture.current = undefined;
        return;
      }

      event.preventDefault();
      // Handle tower paging before OrbitControls' wheel listener can zoom.
      event.stopImmediatePropagation();
      const direction = event.deltaY < 0 ? -1 : 1;
      const time = event.timeStamp;
      let current = gesture.current;
      if (!current || current.nodeId !== closest.id || current.direction !== direction || time - current.time > 180) {
        current = { nodeId: closest.id, time, direction, delta: 0, steppedAt: -Infinity };
        gesture.current = current;
      }
      current.time = time;
      current.delta += Math.abs(delta);
      if (current.delta >= 40 && time - current.steppedAt >= 120) {
        current.delta = 0;
        current.steppedAt = time;
        onStep(closest.id, direction);
      }
    }

    canvas.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => canvas.removeEventListener('wheel', onWheel, true);
  }, [camera, canvas, groupBounds, onGroupScroll, onStep, onStepOwner, owners, scene, towers]);

  return null;
}
