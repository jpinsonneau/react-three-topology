import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function pageCount(total: number, pageSize: number) {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

export function lastPage(total: number, pageSize: number) {
  return pageCount(total, pageSize) - 1;
}

export function pageRange(total: number, page: number, pageSize: number) {
  if (total <= 0) return { start: 0, end: 0 };
  const size = Math.max(1, pageSize);
  const boundedPage = Math.max(0, Math.min(lastPage(total, size), page));
  return {
    start: boundedPage * size + 1,
    end: Math.min((boundedPage + 1) * size, total),
  };
}

export function pageFromScroll(scrollTop: number, clientHeight: number, scrollHeight: number, total: number, pageSize: number) {
  if (!total || !clientHeight || !scrollHeight) return 0;
  const rowHeight = scrollHeight / total;
  return Math.max(0, Math.min(lastPage(total, pageSize),
    Math.floor((scrollTop + clientHeight * 0.5) / Math.max(1, rowHeight * pageSize))));
}

export function scrollTopForPage(scrollHeight: number, total: number, page: number, pageSize: number) {
  if (!total || !scrollHeight) return 0;
  return Math.max(0, Math.min(scrollHeight, page * pageSize * (scrollHeight / total)));
}

export function PagedList({ total, page, pageSize, onPage, children, className = 'owner-pod-page-list', ariaLabel }: {
  total: number; page: number; pageSize: number; onPage: (page: number) => void; children: ReactNode; className?: string; ariaLabel: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);
  useLayoutEffect(() => {
    if (!list.current) return;
    syncing.current = true;
    list.current.scrollTop = scrollTopForPage(list.current.scrollHeight, total, page, pageSize);
    requestAnimationFrame(() => { syncing.current = false; });
  }, [page, pageSize, total]);
  return <div className={className} ref={list} tabIndex={0} role="region" aria-label={ariaLabel}
    onScroll={event => {
      if (syncing.current) return;
      const viewport = event.currentTarget;
      const atEnd = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 2;
      const next = atEnd ? lastPage(total, pageSize) :
        pageFromScroll(viewport.scrollTop, viewport.clientHeight, viewport.scrollHeight, total, pageSize);
      if (next !== page) onPage(next);
    }}>{children}</div>;
}
