import type { Pod } from '../models/topology';

export const endpointColors = {
  selected: '#ffc660',
  source: '#ffc660',
  destination: '#c9a3ff',
  both: '#ff90bf',
};
export type EndpointHighlight = keyof typeof endpointColors;
export type EndpointHighlights = ReadonlyMap<string, EndpointHighlight>;

export const podPreviewLimit = (compact: boolean) => compact ? 6 : 12;
export const ownerPodsPerPage = 9;
export const podLayoutOffset = (compact: boolean) => compact ? -0.15 : 0.22;

export function layoutPods(pods: Pod[], compact: boolean, highlights?: EndpointHighlights, maxVisible = podPreviewLimit(compact)) {
  const baseWidth = compact ? 1.13 : 3.72;
  const baseDepth = compact ? 0.76 : 2.52;
  const wall = compact ? 0.045 : 0.12;
  const wallHeight = compact ? 0.15 : 0.35;
  const podHeight = compact ? 0.14 : 0.38;
  const visible = pods.slice(0, maxVisible);
  const pinned = highlights?.size ? pods.slice(visible.length).filter(pod => highlights.has(pod.id)) : [];
  for (let index = visible.length - 1; index >= 0 && pinned.length; index--) {
    if (!highlights?.has(visible[index].id)) visible[index] = pinned.pop()!;
  }

  const dimensionCount = Math.max(visible.length, maxVisible);
  const columns = Math.ceil(Math.sqrt(Math.max(1, dimensionCount)));
  const rows = Math.ceil(dimensionCount / Math.max(columns, 1));
  const stepX = compact ? 0.32 : 0.9;
  const stepZ = compact ? 0.28 : 0.7;
  const width = Math.max(baseWidth, columns * stepX + (compact ? 0.5 : 0.8));
  const depth = Math.max(baseDepth, rows * stepZ + (compact ? 0.4 : 0.7));
  const entries = visible.map((pod, index) => ({
    pod,
    x: (index % columns - (columns - 1) / 2) * stepX,
    y: wall + podHeight / 2,
    z: (Math.floor(index / columns) - (rows - 1) / 2) * stepZ,
  }));

  const size = Math.max(width, depth);
  return { width: size, depth: size, wall, wallHeight, podHeight, stepX, stepZ, entries };
}
