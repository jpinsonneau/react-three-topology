export const childPageSizes = [4, 9, 16, 25, 36, 49, 64, 81, 100, 256, 1024] as const;
export const smartPageSize = 0;

export function resolveSmartPageSize(setting: number, counts: number[]) {
  if (setting !== smartPageSize) return setting;
  const required = Math.max(1, ...counts);
  return childPageSizes.find(size => size >= required) ?? childPageSizes.at(-1)!;
}

export function pageSizeControlWidth(setting: number) {
  const label = setting === smartPageSize ? 'Smart' : String(setting);
  return `${Math.max(58, label.length * 9 + 28)}px`;
}
