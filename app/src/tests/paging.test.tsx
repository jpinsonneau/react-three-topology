// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { PagedList, lastPage, pageCount, pageFromScroll, pageRange, scrollTopForPage } from '../ui/paging';

describe('paging primitives', () => {
  it('handles empty and invalid page sizes safely', () => {
    expect(pageCount(0, 9)).toBe(1);
    expect(pageCount(10, 0)).toBe(10);
    expect(pageCount(-1, 9)).toBe(1);
  });

  it('maps pages to stable scroll positions', () => {
    expect(scrollTopForPage(1000, 100, 0, 10)).toBe(0);
    expect(scrollTopForPage(1000, 100, 9, 10)).toBe(900);
    expect(pageFromScroll(900, 50, 1000, 100, 10)).toBe(9);
  });

  it('keeps page bounds and ranges consistent', () => {
    expect(lastPage(0, 9)).toBe(0);
    expect(lastPage(25, 10)).toBe(2);
    expect(pageRange(25, 2, 10)).toEqual({ start: 21, end: 25 });
    expect(pageRange(25, 99, 10)).toEqual({ start: 21, end: 25 });
    expect(pageRange(0, 0, 10)).toEqual({ start: 0, end: 0 });
  });
});

describe('PagedList interactions', () => {
  it('reports the page represented by list scrolling', () => {
    const onPage = vi.fn();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 0; });
    const { getByRole } = render(
      <PagedList total={30} page={0} pageSize={10} onPage={onPage} ariaLabel="children">
        <ul>{Array.from({ length: 30 }, (_, index) => <li key={index}>{index}</li>)}</ul>
      </PagedList>,
    );
    const list = getByRole('region');
    let scrollTop = 400;
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, value: 1200 },
      clientHeight: { configurable: true, value: 200 },
      scrollTop: { configurable: true, get: () => scrollTop },
    });
    fireEvent.scroll(list);
    expect(onPage).toHaveBeenCalledWith(1);
    scrollTop = 1000;
    fireEvent.scroll(list);
    expect(onPage).toHaveBeenCalledWith(2);
  });
});
