import assert from 'node:assert/strict';
import test from 'node:test';
import { type FilterableWindow, shouldManageWindow, windowId } from '../shell/windowFilters';

function makeWindow(overrides: Partial<FilterableWindow> = {}): FilterableWindow {
  return {
    windowType: 0,
    minimized: false,
    get_transient_for: () => null,
    is_attached_dialog: () => false,
    is_override_redirect: () => false,
    is_skip_taskbar: () => false,
    is_fullscreen: () => false,
    is_above: () => false,
    is_hidden: () => false,
    ...overrides,
  };
}

test('shouldManageWindow accepts standard visible normal windows', () => {
  assert.equal(shouldManageWindow(makeWindow()), true);
});

test('shouldManageWindow rejects non-normal, minimized, hidden, fullscreen, above, dialog, and utility windows', () => {
  const rejected: Array<[string, Partial<FilterableWindow>]> = [
    ['dialog type', { windowType: 4 }],
    ['minimized', { minimized: true }],
    ['hidden', { is_hidden: () => true }],
    ['native fullscreen', { is_fullscreen: () => true }],
    ['always on top / PiP', { is_above: () => true }],
    ['transient window', { get_transient_for: () => ({}) as never }],
    ['attached dialog', { is_attached_dialog: () => true }],
    ['override-redirect', { is_override_redirect: () => true }],
    ['skip-taskbar', { is_skip_taskbar: () => true }],
  ];

  for (const [label, overrides] of rejected) {
    assert.equal(shouldManageWindow(makeWindow(overrides)), false, `should reject ${label}`);
  }
});

test('windowId stringifies Mutter stable sequence', () => {
  assert.equal(windowId({ get_stable_sequence: () => 42 }), '42');
});
