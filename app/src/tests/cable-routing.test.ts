import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { internalCableLabelPlacements, internalCablePoints } from '../engine/cable-routing';

describe('cable routing', () => {
  it('keeps each segment orthogonal when taking the direct overhead route', () => {
    const points = internalCablePoints(new Vector3(0, 0.4, 0), new Vector3(10, 1.2, 8), 0, false, false, false, false);
    for (let index = 1; index < points.length; index += 1) {
      const from = points[index - 1];
      const to = points[index];
      const changedAxes = [Math.abs(to.x - from.x), Math.abs(to.y - from.y), Math.abs(to.z - from.z)]
        .filter(distance => distance > 1e-8).length;
      expect(changedAxes).toBeLessThanOrEqual(1);
    }
  });

  it('places cable labels only on long horizontal runs', () => {
    const points = [new Vector3(0, 0, 0), new Vector3(0, 2, 0), new Vector3(6, 2, 0), new Vector3(6, 0, 0)];
    const labels = internalCableLabelPlacements(points, 0);
    expect(labels).toHaveLength(1);
    expect(labels[0].position[1]).toBeCloseTo(2.28);
    expect(internalCableLabelPlacements([points[0], points[1], points[3]], 0)).toEqual([]);
  });
});
