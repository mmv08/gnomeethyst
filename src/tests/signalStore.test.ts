import assert from 'node:assert/strict';
import test from 'node:test';
import { type SignalEmitter, SignalStore } from '../shell/signalStore';

function createEmitter(name: string, log: string[]): SignalEmitter {
  let nextId = 1;
  return {
    connect(signal) {
      const id = nextId;
      nextId += 1;
      log.push(`connect:${name}:${signal}:${id}`);
      return id;
    },
    disconnect(id) {
      log.push(`disconnect:${name}:${id}`);
    },
  };
}

test('SignalStore disconnects per-object signals in reverse order and is idempotent', () => {
  const log: string[] = [];
  const store = new SignalStore();
  const win = createEmitter('win', log);

  assert.equal(store.has(win), false);
  store.connect(win, 'shown', () => {});
  store.connect(win, 'size-changed', () => {});
  assert.equal(store.has(win), true);

  store.disconnect(win);
  store.disconnect(win);
  assert.equal(store.has(win), false);

  assert.deepEqual(log, [
    'connect:win:shown:1',
    'connect:win:size-changed:2',
    'disconnect:win:2',
    'disconnect:win:1',
  ]);
});

test('SignalStore disconnectAll tears down objects and signals in reverse registration order', () => {
  const log: string[] = [];
  const store = new SignalStore();
  const display = createEmitter('display', log);
  const window = createEmitter('window', log);

  store.connect(display, 'window-created', () => {});
  store.connect(display, 'workareas-changed', () => {});
  store.connect(window, 'unmanaged', () => {});

  store.disconnectAll();
  store.disconnectAll();

  assert.equal(store.has(display), false);
  assert.equal(store.has(window), false);
  assert.deepEqual(log.slice(3), [
    'disconnect:window:1',
    'disconnect:display:2',
    'disconnect:display:1',
  ]);
});
