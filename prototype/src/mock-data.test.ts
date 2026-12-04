import { describe, expect, it } from 'vitest';
import { defaultSnapshot, generateMockSnapshot } from './mock-data';
import { summarizeDns } from './topology';

describe('generated mock traffic', () => {
  it('gives every generated pod a baseline flow', () => {
    const snapshot = generateMockSnapshot(() => 0.5);
    const sourcePods = new Set(snapshot.flows.map(flow => flow.sourcePodId).filter(Boolean));
    expect(snapshot.pods.length).toBeGreaterThan(0);
    expect(sourcePods.size).toBe(snapshot.pods.length);
  });

  it('includes measurable DNS observations in the default traffic set', () => {
    const summary = summarizeDns(defaultSnapshot.flows);
    expect(summary.count).toBeGreaterThan(10);
    expect(summary.p95Ms).not.toBeNull();
    expect([...defaultSnapshot.flows].sort((a, b) => b.mbps - a.mbps).slice(0, 100).some(flow => flow.dns)).toBe(true);
  });
});
