import assert from 'node:assert/strict';
import test from 'node:test';
import { type BindingHandler, Keybindings } from '../keybindings';
import { type KeybindingName, keybindings } from '../settings';

function createAllHandlers(called: string[]): Record<KeybindingName, BindingHandler> {
  return Object.fromEntries(
    keybindings.map((name) => [
      name,
      () => {
        called.push(name);
      },
    ]),
  ) as Record<KeybindingName, BindingHandler>;
}

test('Keybindings registers all schema keybindings and removes them on destroy', () => {
  const registered = new Map<KeybindingName, BindingHandler>();
  const removed: KeybindingName[] = [];
  const called: string[] = [];

  const kb = new Keybindings(
    {
      add(name, handler) {
        registered.set(name, handler);
      },
      remove(name) {
        removed.push(name);
        registered.delete(name);
      },
    },
    createAllHandlers(called),
  );

  kb.enable();
  assert.equal(registered.size, keybindings.length);

  registered.get('reflow')?.();
  assert.deepEqual(called, ['reflow']);

  kb.destroy();
  assert.equal(registered.size, 0);
  assert.equal(removed.length, keybindings.length);

  // Calling destroy twice does not double-remove.
  kb.destroy();
  assert.equal(removed.length, keybindings.length);
});

test('Keybindings cleans up only partially registered keys if enable fails partway', () => {
  const added: KeybindingName[] = [];
  const removed: KeybindingName[] = [];

  const kb = new Keybindings(
    {
      add(name) {
        if (added.length === 3) throw new Error('simulated Shell failure');
        added.push(name);
      },
      remove(name) {
        removed.push(name);
      },
    },
    createAllHandlers([]),
  );

  assert.throws(() => kb.enable(), /simulated Shell failure/);
  kb.destroy();
  assert.deepEqual(removed, added);
});
