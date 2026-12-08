import assert from 'node:assert/strict';

const pageCount = (total, size) => Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, size)));
const pageFromScroll = (top, viewport, height, total, size) => {
  if (!total || !viewport || !height) return 0;
  const row = height / total;
  return Math.max(0, Math.min(pageCount(total, size) - 1, Math.floor((top + viewport * .5) / Math.max(1, row * size))));
};
const scrollTopForPage = (height, total, page, size) => {
  if (!total || !height) return 0;
  return Math.max(0, Math.min(height, page * size * (height / total)));
};
assert.equal(pageCount(0, 9), 1);
assert.equal(pageCount(49, 9), 6);
assert.equal(pageCount(10, 0), 10);
assert.equal(pageCount(-4, 9), 1);
assert.equal(pageFromScroll(0, 408, 49 * 34, 49, 9), 0);
assert.equal(pageFromScroll(48 * 34, 408, 49 * 34, 49, 9), 5);
assert.equal(pageFromScroll(0, 50, 1000, 100, 10), 0);
assert.equal(pageFromScroll(900, 200, 1000, 100, 10), 9);
assert.equal(pageFromScroll(0, 200, 1000, 0, 10), 0);
assert.equal(scrollTopForPage(1000, 100, 0, 10), 0);
assert.equal(scrollTopForPage(1000, 100, 9, 10), 900);
assert.equal(scrollTopForPage(1000, 100, 999, 10), 1000);
assert.equal(scrollTopForPage(1000, 0, 2, 10), 0);
console.log('paging tests passed');
