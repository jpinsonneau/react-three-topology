import type { DnsObservation, Metric, TlsDetails, TrafficFlow } from './types';

export function dnsSeverity(dns?: DnsObservation) {
  if (!dns) return 0;
  if (dns.responseCode === 'UNKNOWN') return 0;
  if (dns.responseCode === 'NOERROR') return 1;
  return dns.responseCode === 'NXDOMAIN' ? 2 : 3;
}

export function compareDns(a?: DnsObservation, b?: DnsObservation) {
  return dnsSeverity(b) - dnsSeverity(a) || (b?.latencyMs ?? -1) - (a?.latencyMs ?? -1);
}

export function summarizeDns(flows: TrafficFlow[]) {
  const latencies: number[] = [];
  let count = 0;
  let errors = 0;
  let nxDomain = 0;
  for (const { dns } of flows) {
    if (!dns) continue;
    count++;
    const severity = dnsSeverity(dns);
    if (severity === 3) errors++;
    if (severity === 2) nxDomain++;
    if (dns.latencyMs !== null) latencies.push(dns.latencyMs);
  }
  latencies.sort((a, b) => a - b);
  const p95Ms = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null;
  return { count, errors, nxDomain, p95Ms };
}

export function summarizeTls(flows: TrafficFlow[]) {
  const tlsFlows = flows.filter(flow => flow.tls);
  const values = (field: keyof TlsDetails) => [...new Set(tlsFlows.flatMap(flow => flow.tls?.[field] ?? []))];
  return { count: tlsFlows.length, versions: values('versions'), flags: values('flags'), groups: values('groups'), packetTypes: values('packetTypes') };
}

type Signals = Pick<TrafficFlow, 'drops' | 'mbps' | 'rttMs' | 'dns' | 'tls'>;
export function compareFlows(metric: Metric) {
  return (a: Signals, b: Signals) => {
    if (metric === 'drops') return b.drops - a.drops || b.mbps - a.mbps;
    if (metric === 'latency') return (b.rttMs ?? -1) - (a.rttMs ?? -1);
    if (metric === 'dns') return compareDns(a.dns, b.dns) || b.mbps - a.mbps;
    if (metric === 'tls') return Number(Boolean(b.tls)) - Number(Boolean(a.tls)) || b.mbps - a.mbps;
    return b.mbps - a.mbps;
  };
}
