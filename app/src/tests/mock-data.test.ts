import { describe, expect, it } from 'vitest';
import { searchOptions } from '../core/filters';
import { defaultSnapshot, generateMockSnapshot } from '../mock/mock-data';
import { formatCompactNumber, summarizeDns } from '../models/topology';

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

  it('keeps compact metric numbers readable', () => {
    expect(formatCompactNumber(12.659546774895619)).toBe('12.7');
    expect(formatCompactNumber(12659.5)).toBe('12.7k');
    expect(formatCompactNumber(0)).toBe('0');
  });

  it('exposes telemetry facets in global search', () => {
    const options = searchOptions(defaultSnapshot);
    expect(options.some(option => option.kind === 'dns-name')).toBe(true);
    expect(options.some(option => option.kind === 'dns-error')).toBe(true);
    expect(options.some(option => option.kind === 'drops')).toBe(true);
    expect(options.some(option => option.kind === 'tls-version')).toBe(true);
    expect(options.some(option => option.kind === 'tls-message')).toBe(true);
  });

  it('generates the same health dimensions as a live cluster snapshot', () => {
    const snapshot = generateMockSnapshot(() => 0.5);
    expect(snapshot.health).toMatchObject({
      workloads: expect.any(Array), services: expect.any(Object), storage: expect.any(Object),
      policies: expect.any(Object), security: expect.any(Object), scheduling: expect.any(Object),
      application: expect.any(Object), efficiency: expect.any(Object), lifecycle: expect.any(Object),
    });
    expect(snapshot.health?.workloads.length).toBeGreaterThan(0);
    expect(snapshot.nodes.some(node => node.health?.memoryPercent != null)).toBe(true);
    expect(snapshot.pods.some(pod => pod.health != null)).toBe(true);
    expect(snapshot.health?.policies.defaultDenyNamespaces).toBeGreaterThan(0);
    expect(snapshot.health?.policies.details?.some(policy => policy.selectedPods >= 0)).toBe(true);
  });
});
