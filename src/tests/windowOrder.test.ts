import assert from 'node:assert/strict';
import test from 'node:test';
import {
  nextIdInOrder,
  reconcileWindowOrder,
  swapInOrder,
  swapWithMain,
  wrapIndex,
} from '../state/windowOrder';

test('reconcileWindowOrder preserves existing order, appends new windows, and deduplicates', () => {
  assert.deepEqual(reconcileWindowOrder(['b', 'a', 'missing'], ['a', 'b', 'c']), ['b', 'a', 'c']);
  assert.deepEqual(reconcileWindowOrder(['b', 'b', 'a'], ['a', 'b', 'c', 'c']), ['b', 'a', 'c']);
  assert.deepEqual(reconcileWindowOrder([], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(reconcileWindowOrder(['a', 'b'], []), []);
});

test('wrapIndex handles positive, negative, and non-positive lengths', () => {
  assert.equal(wrapIndex(0, 3), 0);
  assert.equal(wrapIndex(3, 3), 0);
  assert.equal(wrapIndex(-1, 3), 2);
  assert.equal(wrapIndex(-4, 3), 2);
  assert.equal(wrapIndex(0, 0), -1);
  assert.equal(wrapIndex(1, -2), -1);
});

test('nextIdInOrder wraps around and handles missing or undefined currentId', () => {
  assert.equal(nextIdInOrder([], undefined, 1), undefined);
  assert.equal(nextIdInOrder(['a'], 'a', 1), 'a');
  assert.equal(nextIdInOrder(['a'], 'a', -1), 'a');
  assert.equal(nextIdInOrder(['a', 'b', 'c'], 'c', 1), 'a');
  assert.equal(nextIdInOrder(['a', 'b', 'c'], 'a', -1), 'c');

  // Missing or unfocused window selects first (forward) or last (backward).
  assert.equal(nextIdInOrder(['a', 'b', 'c'], undefined, 1), 'a');
  assert.equal(nextIdInOrder(['a', 'b', 'c'], undefined, -1), 'c');
  assert.equal(nextIdInOrder(['a', 'b', 'c'], 'floating', 1), 'a');
  assert.equal(nextIdInOrder(['a', 'b', 'c'], 'floating', -1), 'c');
  assert.equal(nextIdInOrder(['a', 'b'], undefined, -1), 'b');
});

test('swapInOrder swaps with wrapped neighbor without mutating input', () => {
  const input = ['a', 'b', 'c'];
  assert.deepEqual(swapInOrder(input, 'a', -1), ['c', 'b', 'a']);
  assert.deepEqual(swapInOrder(input, 'b', 1), ['a', 'c', 'b']);
  assert.deepEqual(swapInOrder(input, 'missing', 1), ['a', 'b', 'c']);
  assert.deepEqual(swapInOrder(['a'], 'a', 1), ['a']);
  assert.deepEqual(input, ['a', 'b', 'c']);
});

test('swapWithMain promotes focused window without mutating input', () => {
  const input = ['a', 'b', 'c'];
  assert.deepEqual(swapWithMain(input, 'c'), ['c', 'b', 'a']);
  assert.deepEqual(swapWithMain(input, 'a'), ['a', 'b', 'c']);
  assert.deepEqual(swapWithMain(input, 'missing'), ['a', 'b', 'c']);
  assert.deepEqual(swapWithMain([], 'a'), []);
  assert.deepEqual(input, ['a', 'b', 'c']);
});
