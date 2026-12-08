export function formatRate(mbps: number) {
  if (mbps > 0 && mbps < 1) return `${Math.round(mbps * 1000).toLocaleString('en-US')} kb/s`;
  const amount = mbps >= 1000 ? mbps / 1000 : mbps;
  const precision = mbps >= 1000 ? 2 : 1;
  return `${amount.toLocaleString('en-US', { maximumFractionDigits: precision })} ${mbps >= 1000 ? 'Gb/s' : 'Mb/s'}`;
}

/** Formats counters for compact cards and labels without exposing float noise. */
export function formatCompactNumber(value: number, maximumFractionDigits = 1) {
  if (!Number.isFinite(value)) return 'Unavailable';
  const absolute = Math.abs(value);
  const units = [
    { threshold: 1e9, suffix: 'B' },
    { threshold: 1e6, suffix: 'M' },
    { threshold: 1e3, suffix: 'k' },
  ];
  const unit = units.find(candidate => absolute >= candidate.threshold);
  const amount = unit ? value / unit.threshold : value;
  const precision = unit || absolute >= 10 ? maximumFractionDigits : Math.min(2, maximumFractionDigits + 1);
  return `${amount.toLocaleString('en-US', { maximumFractionDigits: precision })}${unit?.suffix ?? ''}`;
}

export function formatPacketsPerSecond(value: number) {
  return `${formatCompactNumber(value)} pkt/s`;
}

export function formatMilliseconds(value: number) {
  return `${formatCompactNumber(value)} ms`;
}

export function formatCpu(cores?: number) {
  if (cores == null || !Number.isFinite(cores)) return 'Unavailable';
  if (cores < 1) return `${Math.round(cores * 1000)} mCPU`;
  return `${cores.toLocaleString('en-US', { maximumFractionDigits: 2 })} CPU`;
}

export function formatBytes(bytes?: number) {
  if (bytes == null || !Number.isFinite(bytes)) return 'Unavailable';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString('en-US', { maximumFractionDigits: unit === 0 ? 0 : 1 })} ${units[unit]}`;
}
