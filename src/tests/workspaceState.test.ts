import assert from 'node:assert/strict';
import test from 'node:test';
import { WorkspaceStateStore } from '../state/workspaceState';

test('WorkspaceStateStore isolates window orders per workspace and monitor', () => {
  const store = new WorkspaceStateStore();

  assert.deepEqual(store.getOrder(0, 0), []);
  store.setOrder(0, 0, ['w1', 'w2']);
  store.setOrder(0, 1, ['w3']);
  store.setOrder(1, 0, ['w4']);

  assert.deepEqual(store.getOrder(0, 0), ['w1', 'w2']);
  assert.deepEqual(store.getOrder(0, 1), ['w3']);
  assert.deepEqual(store.getOrder(1, 0), ['w4']);
});

test('WorkspaceStateStore tracks floating windows globally and prunes on removal or reset', () => {
  const store = new WorkspaceStateStore();

  assert.equal(store.isFloating('w1'), false);
  assert.equal(store.toggleFloating('w1'), true);
  assert.equal(store.isFloating('w1'), true);
  assert.equal(store.toggleFloating('w1'), false);
  assert.equal(store.isFloating('w1'), false);

  store.toggleFloating('w2');
  store.removeWindow('w2');
  assert.equal(store.isFloating('w2'), false);

  store.setOrder(0, 0, ['w1']);
  store.toggleFloating('w3');
  store.reset();
  assert.deepEqual(store.getOrder(0, 0), []);
  assert.equal(store.isFloating('w3'), false);
});
