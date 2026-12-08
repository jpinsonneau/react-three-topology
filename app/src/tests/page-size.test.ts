import { describe, expect, it } from 'vitest';
import { childPageSizes, pageSizeControlWidth, resolveSmartPageSize, smartPageSize } from '../ui/page-size';

describe('page size selection', () => {
  it('keeps explicit sizes unchanged', () => {
    expect(resolveSmartPageSize(49, [1, 200])).toBe(49);
  });

  it('chooses the smallest supported square size for Smart', () => {
    expect(resolveSmartPageSize(smartPageSize, [2, 49, 50])).toBe(64);
    expect(resolveSmartPageSize(smartPageSize, [])).toBe(childPageSizes[0]);
    expect(resolveSmartPageSize(smartPageSize, [2000])).toBe(1024);
  });

  it('sizes the selector for Smart and four-digit values', () => {
    expect(pageSizeControlWidth(smartPageSize)).toBe('73px');
    expect(pageSizeControlWidth(1024)).toBe('64px');
  });
});
