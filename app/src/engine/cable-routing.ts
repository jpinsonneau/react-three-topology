import { CubicBezierCurve3, CurvePath, LineCurve3, Vector3 } from 'three';
import type { Position, Route } from './map';

export function flowCurve({ source, destination }: Route, lane: number, sharedSource = true, sharedDestination = true, directSource = true, directDestination = true, sharedLift?: number) {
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

export function internalCablePoints(start: Vector3, end: Vector3, lane: number, sharedStart = true, sharedEnd = true, directStart = true, directEnd = true, startRearZ?: number, endRearZ?: number, startSideLeft?: number, startSideRight?: number, endSideLeft?: number, endSideRight?: number, sharedLift?: number, startGroundRear = false, endGroundRear = false) {
  if (start.distanceToSquared(end) < 0.01) {
    const lift = start.clone().add(new Vector3(0, 2.4 + lane * 0.16, 0));
    return [start, lift, end];
  }
  const rearZ = sharedStart && startRearZ !== undefined ? startRearZ :
    sharedEnd && endRearZ !== undefined ? endRearZ : Math.min(start.z, end.z) - 2.25;
  const laneIndex = Math.abs(lane) % 8;
  const laneZ = (Math.floor(laneIndex / 3) - 1) * 0.34;
  const routedStart = directStart ? start : new Vector3(start.x, startGroundRear ? 0 : start.y, rearZ);
  const routedEnd = directEnd ? end : new Vector3(end.x, endGroundRear ? 0 : end.y, rearZ);
  const startExit = directStart ? new Vector3(start.x, start.y, startRearZ ?? start.z) : routedStart;
  const endExit = directEnd ? new Vector3(end.x, end.y, endRearZ ?? end.z) : routedEnd;
  if (!sharedStart && !sharedEnd && startRearZ === undefined && endRearZ === undefined) {
    const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
    return [directStart ? start : routedStart, startExit, new Vector3(startExit.x, lift, startExit.z),
      new Vector3(endExit.x, lift, startExit.z), new Vector3(endExit.x, lift, endExit.z), endExit, directEnd ? end : routedEnd];
  }
  if (startRearZ !== undefined || endRearZ !== undefined) {
    const sideRight = Math.max(startSideRight ?? start.x + 3.2, endSideRight ?? end.x + 3.2);
    const sideLeft = Math.min(startSideLeft ?? start.x - 3.2, endSideLeft ?? end.x - 3.2);
    const sideX = (start.x + end.x) >= 0 ? sideRight : sideLeft;
    const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
    const startLift = new Vector3(startExit.x, lift, startExit.z);
    const laneOffset = (sharedStart || sharedEnd) ? laneZ : 0;
    const startSideBase = new Vector3(sideX, lift, startExit.z);
    const startSide = new Vector3(sideX, lift, startExit.z + laneOffset);
    const destinationZ = directEnd ? end.z : endExit.z;
    const endSide = new Vector3(sideX, lift, destinationZ + laneOffset);
    const endSideBase = new Vector3(sideX, lift, destinationZ);
    const endApproach = new Vector3(end.x, lift, destinationZ);
    return [directStart ? start : routedStart, startExit, startLift, startSideBase, startSide,
      endSide, endSideBase, endApproach, directEnd ? end : routedEnd];
  }
  const lift = sharedLift ?? (Math.max(routedStart.y, routedEnd.y, 1.15) + 1.65);
  const trunkZ = rearZ + ((sharedStart || sharedEnd) ? laneZ : 0);
  const startLift = new Vector3(startExit.x, lift, startExit.z);
  const endLift = new Vector3(endExit.x, lift, endExit.z);
  const startTrunk = new Vector3(startLift.x, lift, trunkZ);
  const endTrunk = new Vector3(endLift.x, lift, trunkZ);
  return [directStart ? start : routedStart, startExit, startLift, startTrunk,
    endTrunk, endLift, endExit, directEnd ? end : routedEnd];
}

export function internalCableLabelPlacements(points: Vector3[], lane: number) {
  const candidates: { from: Vector3; dx: number; dz: number; length: number; heading: number }[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    if (length < 4.5 || Math.abs(to.y - from.y) > 0.08) continue;
    let yaw = Math.atan2(-dz, dx);
    if (yaw > Math.PI / 2) yaw -= Math.PI;
    if (yaw < -Math.PI / 2) yaw += Math.PI;
    candidates.push({ from, dx, dz, length, heading: yaw });
  }
  const segment = candidates.sort((a, b) => b.length - a.length)[0];
  if (!segment) return [];
  const fractions = [0.32, 0.5, 0.68, 0.41];
  const fraction = fractions[Math.abs(lane) % fractions.length];
  return [{
    position: [segment.from.x + segment.dx * fraction, segment.from.y + 0.28, segment.from.z + segment.dz * fraction] as Position,
    heading: segment.heading,
  }];
}
