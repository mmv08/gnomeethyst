import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LAYOUT_CYCLE } from '../layouts/registry';
import { GnomeethystSettings, type SettingsBackend } from '../settings';

function createMemorySettings(initial: Record<string, unknown> = {}): SettingsBackend {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    get_boolean: (key: string) => Boolean(store.get(key) ?? true),
    set_boolean: (key: string, value: boolean) => {
      store.set(key, value);
      return true;
    },
    get_string: (key: string) => String(store.get(key) ?? 'tall'),
    set_string: (key: string, value: string) => {
      store.set(key, value);
      return true;
    },
    get_strv: (key: string) => (store.get(key) as string[] | undefined) ?? [],
    get_double: (key: string) => Number(store.get(key) ?? 0.5),
    set_double: (key: string, value: number) => {
      store.set(key, value);
      return true;
    },
    get_int: (key: string) => Number(store.get(key) ?? 0),
    set_int: (key: string, value: number) => {
      store.set(key, value);
      return true;
    },
    connect: () => 1,
    disconnect: () => {},
  } as unknown as SettingsBackend;
}

test('GnomeethystSettings falls back cleanly on invalid layout and layoutCycle values', () => {
  const settings = new GnomeethystSettings(
    createMemorySettings({
      'current-layout': 'removed-layout',
      'layout-cycle': ['bogus', 'also-bogus'],
    }),
  );

  assert.equal(settings.currentLayout, 'tall');
  assert.deepEqual(settings.layoutCycle, DEFAULT_LAYOUT_CYCLE);
});

test('GnomeethystSettings filters invalid keys from layoutCycle while preserving valid ones', () => {
  const settings = new GnomeethystSettings(
    createMemorySettings({
      'layout-cycle': ['wide', 'invalid', 'column'],
    }),
  );

  assert.deepEqual(settings.layoutCycle, ['wide', 'column']);
});

test('GnomeethystSettings clamps mainPaneRatio, mainPaneCount, and negative gaps', () => {
  const backend = createMemorySettings({
    'main-pane-ratio': 5,
    'main-pane-count': -2,
    'inner-gap': -8,
    'outer-gap': -4,
  });
  const settings = new GnomeethystSettings(backend);

  assert.deepEqual(settings.layoutState, { mainPaneRatio: 0.9, mainPaneCount: 1 });
  assert.equal(settings.innerGap, 0);
  assert.equal(settings.outerGap, 0);

  settings.mainPaneRatio = 0.01;
  settings.mainPaneCount = 3.8;
  assert.deepEqual(settings.layoutState, { mainPaneRatio: 0.1, mainPaneCount: 3 });

  settings.tilingEnabled = false;
  assert.equal(settings.tilingEnabled, false);
  settings.currentLayout = 'wide';
  assert.equal(settings.currentLayout, 'wide');
});
