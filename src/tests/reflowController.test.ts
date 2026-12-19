import assert from 'node:assert/strict';
import test from 'node:test';
import type { Rect } from '../layouts/types';
import { GnomeethystSettings, type SettingsBackend } from '../settings';
import { ReflowController, type ReflowHost, type ReflowWindow } from '../shell/reflowController';
import type { SignalEmitter } from '../shell/signalStore';

class FakeEmitter implements SignalEmitter {
  private nextId = 1;
  readonly handlers = new Map<number, { signal: string; cb: (...args: unknown[]) => void }>();

  connect(signal: string, cb: (...args: unknown[]) => void): number {
    const id = this.nextId;
    this.nextId += 1;
    this.handlers.set(id, { signal, cb });
    return id;
  }

  disconnect(id: number): void {
    this.handlers.delete(id);
  }

  emit(signal: string, ...args: unknown[]): void {
    for (const entry of [...this.handlers.values()]) {
      if (entry.signal === signal) entry.cb(this, ...args);
    }
  }
}

class FakeWindow extends FakeEmitter implements ReflowWindow {
  windowType = 0;
  minimized = false;
  maximizedHorizontally = false;
  maximizedVertically = false;
  monitor: number;
  frame: Rect;
  fullscreen = false;
  above = false;
  hidden = false;
  raiseCount = 0;
  moveCalls: Rect[] = [];
  private readonly clampMove?: (rect: Rect) => Rect;

  constructor(
    private readonly sequence: number,
    options: {
      monitor?: number;
      frame?: Rect;
      windowType?: number;
      clampMove?: (rect: Rect) => Rect;
    } = {},
  ) {
    super();
    this.monitor = options.monitor ?? 0;
    this.frame = options.frame ?? { x: 0, y: 0, width: 400, height: 300 };
    if (options.windowType !== undefined) this.windowType = options.windowType;
    this.clampMove = options.clampMove;
  }

  get_stable_sequence(): number {
    return this.sequence;
  }

  get_monitor(): number {
    return this.monitor;
  }

  get_frame_rect() {
    return this.frame as ReturnType<ReflowWindow['get_frame_rect']>;
  }

  get_transient_for() {
    return null;
  }

  is_attached_dialog(): boolean {
    return false;
  }

  is_override_redirect(): boolean {
    return false;
  }

  is_skip_taskbar(): boolean {
    return false;
  }

  is_fullscreen(): boolean {
    return this.fullscreen;
  }

  is_above(): boolean {
    return this.above;
  }

  is_hidden(): boolean {
    return this.hidden;
  }

  unmaximize(): void {
    this.maximizedHorizontally = false;
    this.maximizedVertically = false;
  }

  move_resize_frame(_userOp: boolean, x: number, y: number, width: number, height: number): void {
    const requested = { x, y, width, height };
    this.moveCalls.push(requested);
    this.frame = this.clampMove ? this.clampMove(requested) : requested;
  }

  raise(): void {
    this.raiseCount += 1;
  }
}

class FakeSettingsBackend extends FakeEmitter {
  private readonly values = new Map<string, unknown>([
    ['tiling-enabled', true],
    ['current-layout', 'tall'],
    ['layout-cycle', ['tall', 'fullscreen', 'wide', 'column']],
    ['main-pane-ratio', 0.5],
    ['main-pane-count', 1],
    ['inner-gap', 0],
    ['outer-gap', 0],
  ]);

  get_boolean(key: string): boolean {
    return Boolean(this.values.get(key));
  }

  set_boolean(key: string, value: boolean): boolean {
    this.values.set(key, value);
    this.emit(`changed::${key}`);
    return true;
  }

  get_string(key: string): string {
    return String(this.values.get(key) ?? '');
  }

  set_string(key: string, value: string): boolean {
    this.values.set(key, value);
    this.emit(`changed::${key}`);
    return true;
  }

  get_strv(key: string): string[] {
    return (this.values.get(key) as string[] | undefined) ?? [];
  }

  setStrv(key: string, value: string[]): void {
    this.values.set(key, value);
  }

  get_double(key: string): number {
    return Number(this.values.get(key) ?? 0);
  }

  set_double(key: string, value: number): boolean {
    this.values.set(key, value);
    this.emit(`changed::${key}`);
    return true;
  }

  get_int(key: string): number {
    return Number(this.values.get(key) ?? 0);
  }

  set_int(key: string, value: number): boolean {
    this.values.set(key, value);
    this.emit(`changed::${key}`);
    return true;
  }
}

function createHarness(options: { monitors?: Array<{ index: number; workArea: Rect }> } = {}) {
  const monitorList = options.monitors ?? [
    { index: 0, workArea: { x: 0, y: 0, width: 1000, height: 800 } },
  ];
  const display = Object.assign(new FakeEmitter(), { focus_window: null as FakeWindow | null });
  const workspaceManager = new FakeEmitter();
  const windowManager = new FakeEmitter();
  const layoutManager = new FakeEmitter();

  const windows: FakeWindow[] = [];
  let activeWorkspaceIndex = 0;
  let overviewVisible = false;
  let nextTimerId = 1;
  let timerCreates = 0;
  let timerClears = 0;
  const timers = new Map<number, () => void>();
  const activated: FakeWindow[] = [];
  const notifications: Array<{ title: string; body: string }> = [];

  const settingsBackend = new FakeSettingsBackend();
  const settings = new GnomeethystSettings(settingsBackend as unknown as SettingsBackend);

  const host: ReflowHost<FakeWindow> = {
    display,
    workspaceManager: Object.assign(workspaceManager, {
      get_active_workspace: () => ({ list_windows: () => [...windows] }),
      get_active_workspace_index: () => activeWorkspaceIndex,
    }),
    windowManager,
    layoutManager: Object.assign(layoutManager, {
      get monitors() {
        return monitorList.map(({ index }) => ({ index }));
      },
      get primaryIndex() {
        return monitorList[0]?.index ?? -1;
      },
      getWorkAreaForMonitor: (index: number) => {
        const match = monitorList.find((m) => m.index === index);
        assert.ok(match, `missing monitor ${index}`);
        return match.workArea;
      },
    }),
    normalWindowType: 0,
    isOverviewVisible: () => overviewVisible,
    getWindowActors: () => windows.map((metaWindow) => ({ metaWindow })),
    activateWindow: (win) => {
      activated.push(win);
      display.focus_window = win;
    },
    notify: (title, body) => {
      notifications.push({ title, body });
    },
    setTimeout: (_ms, cb) => {
      timerCreates += 1;
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, cb);
      return id;
    },
    clearTimeout: (id) => {
      timerClears += 1;
      timers.delete(id);
    },
  };

  const controller = new ReflowController(settings, host);

  return {
    controller,
    settings,
    settingsBackend,
    display,
    workspaceManager,
    windowManager,
    layoutManager,
    windows,
    timers,
    get timerStats() {
      return { creates: timerCreates, clears: timerClears };
    },
    activated,
    notifications,
    setOverviewVisible(value: boolean) {
      overviewVisible = value;
    },
    setActiveWorkspace(index: number) {
      activeWorkspaceIndex = index;
    },
    flushTimers() {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, cb] of pending) cb();
    },
  };
}

test('ReflowController debounces bursty window signals and tiles existing windows on enable', () => {
  const h = createHarness();
  const w1 = new FakeWindow(1);
  const w2 = new FakeWindow(2);
  h.windows.push(w1, w2);

  h.controller.enable();
  assert.equal(h.timers.size, 1);

  // Rapid position/size bursts coalesce onto the existing timer without cancel/re-arm churn.
  for (let i = 0; i < 50; i += 1) {
    w1.emit('position-changed');
    w2.emit('size-changed');
  }
  assert.equal(h.timers.size, 1);
  assert.deepEqual(h.timerStats, { creates: 1, clears: 0 });

  h.flushTimers();
  assert.deepEqual(w1.frame, { x: 0, y: 0, width: 500, height: 800 });
  assert.deepEqual(w2.frame, { x: 500, y: 0, width: 500, height: 800 });
});

test('cycleLayout wraps on-cycle and recovers cleanly when currentLayout is outside layoutCycle', () => {
  const h = createHarness();
  h.settingsBackend.setStrv('layout-cycle', ['tall', 'wide']);
  h.controller.enable();
  h.flushTimers();

  h.controller.cycleLayout(1);
  assert.equal(h.settings.currentLayout, 'wide');
  h.controller.cycleLayout(1);
  assert.equal(h.settings.currentLayout, 'tall');

  // Select a layout not in layout-cycle, then cycle forward -> first item ('tall').
  h.controller.selectLayout('column');
  h.controller.cycleLayout(1);
  assert.equal(h.settings.currentLayout, 'tall');

  // Cycle backward from off-cycle layout -> last item ('wide').
  h.controller.selectLayout('column');
  h.controller.cycleLayout(-1);
  assert.equal(h.settings.currentLayout, 'wide');
});

test('resizeMainPane avoids floating-point drift and changeMainPaneCount clamps cleanly', () => {
  const h = createHarness();
  h.controller.enable();

  h.controller.resizeMainPane(1);
  h.controller.resizeMainPane(1);
  assert.equal(h.settings.layoutState.mainPaneRatio, 0.6);

  h.controller.changeMainPaneCount(2);
  assert.equal(h.settings.layoutState.mainPaneCount, 3);
  h.controller.changeMainPaneCount(-10);
  assert.equal(h.settings.layoutState.mainPaneCount, 1);
});

test('focusWindow, swapWindow, and swapFocusedWithMain respect order and skip floating windows', () => {
  const h = createHarness();
  const w1 = new FakeWindow(1);
  const w2 = new FakeWindow(2);
  const w3 = new FakeWindow(3);
  h.windows.push(w1, w2, w3);
  h.display.focus_window = w1;
  h.controller.enable();
  h.flushTimers();

  h.controller.focusWindow(1);
  assert.equal(h.display.focus_window, w2);

  h.controller.swapWindow(1);
  h.flushTimers();
  // Order is now [w1, w3, w2], so w3 gets top-right and w2 gets bottom-right.
  assert.deepEqual(w3.frame, { x: 500, y: 0, width: 500, height: 400 });
  assert.deepEqual(w2.frame, { x: 500, y: 400, width: 500, height: 400 });

  h.controller.swapFocusedWithMain();
  h.flushTimers();
  // w2 is now main (left half).
  assert.deepEqual(w2.frame, { x: 0, y: 0, width: 500, height: 800 });
});

test('toggleFloat persists across monitors, ignores dialogs, and cleans up on unmanaged', () => {
  const h = createHarness({
    monitors: [
      { index: 0, workArea: { x: 0, y: 0, width: 1000, height: 800 } },
      { index: 1, workArea: { x: 1000, y: 0, width: 1000, height: 800 } },
    ],
  });
  const w1 = new FakeWindow(1, { monitor: 0 });
  const w2 = new FakeWindow(2, { monitor: 0 });
  const dialog = new FakeWindow(3, { monitor: 0, windowType: 4 });
  h.windows.push(w1, w2, dialog);
  h.controller.enable();
  h.flushTimers();

  // Floating a dialog is ignored.
  h.display.focus_window = dialog;
  h.controller.toggleFloat();

  // Float w2 -> w1 expands to full width.
  h.display.focus_window = w2;
  h.controller.toggleFloat();
  h.flushTimers();
  assert.deepEqual(w1.frame, { x: 0, y: 0, width: 1000, height: 800 });

  // Moving floated w2 to monitor 1 keeps it floating (not moved by reflow).
  const movesBefore = w2.moveCalls.length;
  w2.monitor = 1;
  h.display.emit('window-entered-monitor');
  h.flushTimers();
  assert.equal(w2.moveCalls.length, movesBefore);

  // Closing w2 cleans up floating state.
  h.windows.splice(h.windows.indexOf(w2), 1);
  w2.emit('unmanaged');
  assert.equal(w2.handlers.size, 0);
});

test('toggleTiling updates panel indicator immediately and displayCurrentLayout notifies status', () => {
  const h = createHarness();
  const statusUpdates: Array<[string, boolean]> = [];
  h.controller.onLayoutChanged((name, enabled) => statusUpdates.push([name, enabled]));
  h.controller.enable();
  h.flushTimers();

  h.controller.toggleTiling();
  assert.deepEqual(statusUpdates.at(-1), ['Tall', false]);
  h.controller.displayCurrentLayout();
  assert.deepEqual(h.notifications.at(-1), { title: 'Gnomeethyst', body: 'Tall (off)' });

  h.controller.toggleTiling();
  h.controller.displayCurrentLayout();
  assert.deepEqual(h.notifications.at(-1), { title: 'Gnomeethyst', body: 'Tall' });
});

test('grab-op-begin suppresses reflow mid-drag and grab-op-end reflows on release', () => {
  const h = createHarness();
  const w1 = new FakeWindow(1);
  const w2 = new FakeWindow(2);
  h.windows.push(w1, w2);
  h.controller.enable();
  h.flushTimers();

  const movesBefore = w1.moveCalls.length;
  h.display.emit('grab-op-begin');
  w1.frame = { x: 200, y: 200, width: 500, height: 800 };
  w1.emit('position-changed');
  assert.equal(h.timers.size, 0);
  h.controller.reflow();
  assert.equal(w1.moveCalls.length, movesBefore);

  h.display.emit('grab-op-end');
  assert.equal(h.timers.size, 1);
  h.flushTimers();
  assert.deepEqual(w1.frame, { x: 0, y: 0, width: 500, height: 800 });
});

test('Wayland settle guard stops infinite reflow loops on constrained windows and resets on forceReflow', () => {
  const h = createHarness();
  // Simulated terminal that rounds width down by 6px (>= 2px tolerance).
  const terminal = new FakeWindow(1, {
    clampMove: (r) => ({ ...r, width: r.width - 6 }),
  });
  h.windows.push(terminal);
  h.controller.enable();

  // Simulate repeated async size-changed callbacks after each reflow.
  for (let i = 0; i < 6; i += 1) {
    h.flushTimers();
    terminal.emit('size-changed');
  }
  assert.equal(terminal.moveCalls.length, 2);

  // Manual forceReflow clears the settle guard and tries again.
  h.controller.forceReflow();
  h.flushTimers();
  assert.equal(terminal.moveCalls.length, 3);
});

test('Fullscreen layout raises focused window once on its monitor and skips when Overview is open', () => {
  const h = createHarness({
    monitors: [
      { index: 0, workArea: { x: 0, y: 0, width: 1000, height: 800 } },
      { index: 1, workArea: { x: 1000, y: 0, width: 1000, height: 800 } },
    ],
  });
  const w1 = new FakeWindow(1, { monitor: 0 });
  const w2 = new FakeWindow(2, { monitor: 1 });
  h.windows.push(w1, w2);
  h.display.focus_window = w1;
  h.settings.currentLayout = 'fullscreen';
  h.controller.enable();

  h.flushTimers();
  assert.equal(w1.raiseCount, 1);
  assert.equal(w2.raiseCount, 0);
  assert.equal(h.activated.length, 0);

  // While GNOME Overview is open, reflow does not raise or exit Overview.
  h.setOverviewVisible(true);
  h.controller.forceReflow();
  h.flushTimers();
  assert.equal(w1.raiseCount, 1);
});

test('notify::fullscreen excludes native fullscreen window and restores it when exiting fullscreen', () => {
  const h = createHarness();
  const w1 = new FakeWindow(1);
  const w2 = new FakeWindow(2);
  h.windows.push(w1, w2);
  h.controller.enable();
  h.flushTimers();

  w1.fullscreen = true;
  w1.emit('notify::fullscreen');
  h.flushTimers();
  // w2 now gets the full workArea while w1 is native fullscreen.
  assert.deepEqual(w2.frame, { x: 0, y: 0, width: 1000, height: 800 });

  w1.fullscreen = false;
  w1.emit('notify::fullscreen');
  h.flushTimers();
  assert.deepEqual(w2.frame, { x: 0, y: 0, width: 500, height: 800 });
  assert.deepEqual(w1.frame, { x: 500, y: 0, width: 500, height: 800 });
});

test('destroy cancels timers, disconnects all global and window signals, and clears callbacks', () => {
  const h = createHarness({ monitors: [] });
  const w1 = new FakeWindow(1);
  h.windows.push(w1);

  let callbackCalls = 0;
  h.controller.onLayoutChanged(() => {
    callbackCalls += 1;
  });
  h.controller.enable();
  assert.equal(h.timers.size, 1);
  assert.ok(h.display.handlers.size > 0);
  assert.ok(w1.handlers.size > 0);

  // Empty monitors list does not throw on reflow or focusWindow.
  h.controller.reflow();
  h.controller.focusWindow(1);

  h.controller.destroy();
  assert.equal(h.timers.size, 0);
  assert.equal(h.display.handlers.size, 0);
  assert.equal(h.workspaceManager.handlers.size, 0);
  assert.equal(h.windowManager.handlers.size, 0);
  assert.equal(h.layoutManager.handlers.size, 0);
  assert.equal(h.settingsBackend.handlers.size, 0);
  assert.equal(w1.handlers.size, 0);

  const callsBefore = callbackCalls;
  h.controller.displayCurrentLayout();
  assert.equal(callbackCalls, callsBefore);
});

test('onLayoutChanged suppresses duplicate unchanged emissions during steady-state reflows', () => {
  const h = createHarness();
  const w1 = new FakeWindow(1);
  h.windows.push(w1);

  const updates: Array<[string, boolean]> = [];
  h.controller.onLayoutChanged((name, enabled) => updates.push([name, enabled]));
  h.controller.enable();
  h.flushTimers();
  h.controller.reflow();
  h.controller.reflow();

  assert.deepEqual(updates, [['Tall', true]]);

  h.controller.selectLayout('wide');
  h.flushTimers();
  assert.deepEqual(updates, [
    ['Tall', true],
    ['Wide', true],
  ]);
});
