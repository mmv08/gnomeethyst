import GLib from 'gi://GLib';
import System from 'system';
import { type BindingHandler, Keybindings } from '../keybindings';
import { DEFAULT_LAYOUT_CYCLE, getLayout } from '../layouts/registry';
import { DEFAULT_LAYOUT_STATE, type LayoutKey, type Rect } from '../layouts/types';
import {
  GnomeethystSettings,
  type KeybindingName,
  keybindings,
  type SettingsBackend,
} from '../settings';
import { computeWindowFrame } from '../shell/frameApplier';
import { ReflowController, type ReflowHost, type ReflowWindow } from '../shell/reflowController';
import type { SignalEmitter } from '../shell/signalStore';
import { reconcileWindowOrder } from '../state/windowOrder';

type GcMemoryInfo = {
  gcBytes: number;
  mallocBytes: number;
  minorGCCount: number;
  majorGCCount: number;
};

type JsMemorySnapshot = {
  gcHeapKb: number;
  mallocKb: number;
};

type ProcessMemorySnapshot = {
  rssAnonKb: number;
  vmRssKb: number;
};

type IdleMemorySample = {
  windowCount: number;
  beforeEnable: JsMemorySnapshot;
  enabledIdle: JsMemorySnapshot;
  idleDelta: JsMemorySnapshot;
  afterDestroyDelta: JsMemorySnapshot;
};

type FfiCounts = {
  timers: number;
  frameReads: number;
  frameWrites: number;
  queries: number;
  total: number;
};

type TickBenchmarkResult = {
  name: string;
  samples: number;
  meanUs: number;
  p50Us: number;
  p95Us: number;
  p99Us: number;
  maxUs: number;
  ffiPerOp: FfiCounts;
  minorGCs: number;
  majorGCs: number;
};

type MicroBenchmarkResult = {
  name: string;
  ops: number;
  meanUs: number;
  p50Us: number;
  opsPerSec: number;
};

type SoakResult = {
  warmupCycles: number;
  checkpoint1Cycles: number;
  measuredCycles: number;
  totalMs: number;
  meanUsPerCycle: number;
  gcHeapDeltaKb: number;
  mallocDeltaKb: number;
  gcBytesPerCycle: number;
  mallocBytesPerCycle: number;
  minorGCs: number;
  majorGCs: number;
  leakedWindowHandlers: number;
};

type BenchReport = {
  runtime: string;
  processMemory: ProcessMemorySnapshot;
  idleMemory: IdleMemorySample[];
  tickBenchmarks: TickBenchmarkResult[];
  microBenchmarks: MicroBenchmarkResult[];
  soak: SoakResult;
};

const utf8Decoder = new TextDecoder();
let memoryProbeCounter = 0;

class BenchEmitter implements SignalEmitter {
  private nextId = 1;
  readonly handlers = new Map<number, { signal: string; cb: (...args: unknown[]) => void }>();
  private readonly bySignal = new Map<string, Set<(...args: unknown[]) => void>>();

  connect(signal: string, cb: (...args: unknown[]) => void): number {
    const id = this.nextId;
    this.nextId += 1;
    this.handlers.set(id, { signal, cb });
    let listeners = this.bySignal.get(signal);
    if (!listeners) {
      listeners = new Set();
      this.bySignal.set(signal, listeners);
    }
    listeners.add(cb);
    return id;
  }

  disconnect(id: number): void {
    const entry = this.handlers.get(id);
    if (!entry) return;
    this.handlers.delete(id);
    const listeners = this.bySignal.get(entry.signal);
    if (listeners) {
      listeners.delete(entry.cb);
      if (listeners.size === 0) this.bySignal.delete(entry.signal);
    }
  }

  emit(signal: string, ...args: unknown[]): void {
    const listeners = this.bySignal.get(signal);
    if (!listeners) return;
    for (const cb of listeners) {
      cb(this, ...args);
    }
  }
}

type FfiTracker = {
  timers: number;
  frameReads: number;
  frameWrites: number;
  queries: number;
};

class BenchWindow extends BenchEmitter implements ReflowWindow {
  windowType = 0;
  minimized = false;
  maximizedHorizontally = false;
  maximizedVertically = false;
  frame: Rect = { x: 0, y: 0, width: 400, height: 300 };

  constructor(
    private readonly sequence: number,
    readonly monitor: number,
    private readonly ffi: FfiTracker,
  ) {
    super();
  }

  get_stable_sequence(): number {
    return this.sequence;
  }

  get_monitor(): number {
    return this.monitor;
  }

  get_frame_rect() {
    this.ffi.frameReads += 1;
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
    return false;
  }

  is_above(): boolean {
    return false;
  }

  is_hidden(): boolean {
    return false;
  }

  unmaximize(): void {
    this.ffi.frameWrites += 1;
    this.maximizedHorizontally = false;
    this.maximizedVertically = false;
  }

  move_resize_frame(_userOp: boolean, x: number, y: number, width: number, height: number): void {
    this.ffi.frameWrites += 1;
    this.frame = { x, y, width, height };
  }

  raise(): void {}
}

class BenchSettingsBackend extends BenchEmitter {
  private readonly values = new Map<string, unknown>([
    ['tiling-enabled', true],
    ['current-layout', 'tall'],
    ['layout-cycle', [...DEFAULT_LAYOUT_CYCLE]],
    ['main-pane-ratio', 0.5],
    ['main-pane-count', 1],
    ['inner-gap', 8],
    ['outer-gap', 8],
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

function createBenchEnvironment(windowCount: number, monitorCount = 1) {
  const ffi: FfiTracker = { timers: 0, frameReads: 0, frameWrites: 0, queries: 0 };
  const monitors = Array.from({ length: monitorCount }, (_, index) => ({
    index,
    workArea: { x: index * 1920, y: 32, width: 1920, height: 1048 },
  }));
  const monitorRefs = monitors.map(({ index }) => ({ index }));
  const display = Object.assign(new BenchEmitter(), { focus_window: null as BenchWindow | null });
  const workspaceManager = new BenchEmitter();
  const windowManager = new BenchEmitter();
  const layoutManager = new BenchEmitter();
  const settingsBackend = new BenchSettingsBackend();
  const registeredKeybindings = new Map<KeybindingName, BindingHandler>();

  const windows: BenchWindow[] = Array.from(
    { length: windowCount },
    (_, i) => new BenchWindow(i + 1, i % monitorCount, ffi),
  );
  display.focus_window = windows[0] ?? null;

  const workspace = {
    list_windows: () => {
      ffi.queries += 1;
      return windows;
    },
  };

  let nextTimerId = 1;
  let pendingTimerId = 0;
  let pendingTimerCb: (() => void) | null = null;

  const host: ReflowHost<BenchWindow> = {
    display,
    workspaceManager: Object.assign(workspaceManager, {
      get_active_workspace: () => workspace,
      get_active_workspace_index: () => 0,
    }),
    windowManager,
    layoutManager: Object.assign(layoutManager, {
      monitors: monitorRefs,
      primaryIndex: 0,
      getWorkAreaForMonitor: (index: number) => {
        ffi.queries += 1;
        return monitors[index]?.workArea ?? { x: 0, y: 0, width: 1920, height: 1080 };
      },
    }),
    normalWindowType: 0,
    isOverviewVisible: () => false,
    getWindowActors: () => {
      ffi.queries += 1;
      return windows.map((metaWindow) => ({ metaWindow }));
    },
    activateWindow: (win) => {
      display.focus_window = win;
    },
    notify: () => {},
    setTimeout: (_ms, cb) => {
      ffi.timers += 1;
      const id = nextTimerId;
      nextTimerId += 1;
      pendingTimerId = id;
      pendingTimerCb = cb;
      return id;
    },
    clearTimeout: (id) => {
      ffi.timers += 1;
      if (pendingTimerId === id) {
        pendingTimerId = 0;
        pendingTimerCb = null;
      }
    },
  };

  const keybindingRegistrar = {
    add(name: KeybindingName, handler: BindingHandler): void {
      registeredKeybindings.set(name, handler);
    },
    remove(name: KeybindingName): void {
      registeredKeybindings.delete(name);
    },
  };

  const flush = (): number => {
    const cb = pendingTimerCb;
    if (!cb) return 0;
    pendingTimerId = 0;
    pendingTimerCb = null;
    cb();
    return 1;
  };

  const resetFfi = (): void => {
    ffi.timers = 0;
    ffi.frameReads = 0;
    ffi.frameWrites = 0;
    ffi.queries = 0;
  };

  const snapshotFfi = (): FfiCounts => ({
    timers: ffi.timers,
    frameReads: ffi.frameReads,
    frameWrites: ffi.frameWrites,
    queries: ffi.queries,
    total: ffi.timers + ffi.frameReads + ffi.frameWrites + ffi.queries,
  });

  return {
    ffi,
    display,
    settingsBackend,
    host,
    windows,
    keybindingRegistrar,
    registeredKeybindings,
    createWindow: (sequence: number, monitor = 0) => new BenchWindow(sequence, monitor, ffi),
    flush,
    resetFfi,
    snapshotFfi,
  };
}

function createKeybindingHandlers(
  controller: ReflowController<BenchWindow>,
): Record<KeybindingName, BindingHandler> {
  return Object.fromEntries(
    keybindings.map((name) => [name, () => controller.forceReflow()]),
  ) as Record<KeybindingName, BindingHandler>;
}

function attachExtension(env: ReturnType<typeof createBenchEnvironment>) {
  const settings = new GnomeethystSettings(env.settingsBackend as unknown as SettingsBackend);
  const controller = new ReflowController(settings, env.host);
  const kb = new Keybindings(env.keybindingRegistrar, createKeybindingHandlers(controller));
  kb.enable();
  controller.enable();
  env.flush();
  return {
    settings,
    controller,
    destroy(): void {
      kb.destroy();
      controller.destroy();
    },
  };
}

function formatGjsVersion(version: number): string {
  const major = Math.floor(version / 10000);
  const minor = Math.floor((version % 10000) / 100);
  const patch = version % 100;
  return `gjs ${major}.${minor}.${patch}`;
}

function readProcessMemory(): ProcessMemorySnapshot {
  const [ok, bytes] = GLib.file_get_contents('/proc/self/status');
  if (!ok) return { rssAnonKb: 0, vmRssKb: 0 };
  const text = utf8Decoder.decode(bytes);
  return {
    rssAnonKb: Number(text.match(/^RssAnon:\s+(\d+)\s+kB/m)?.[1] ?? 0),
    vmRssKb: Number(text.match(/^VmRSS:\s+(\d+)\s+kB/m)?.[1] ?? 0),
  };
}

function readMemoryInfo(): GcMemoryInfo {
  memoryProbeCounter += 1;
  const path = `${GLib.get_tmp_dir()}/gnomeethyst-bench-${memoryProbeCounter}-${GLib.get_monotonic_time()}.json`;
  try {
    System.dumpMemoryInfo(path);
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok) return { gcBytes: 0, mallocBytes: 0, minorGCCount: 0, majorGCCount: 0 };
    const text = utf8Decoder.decode(bytes);
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1) {
      return { gcBytes: 0, mallocBytes: 0, minorGCCount: 0, majorGCCount: 0 };
    }
    const parsed = JSON.parse(text.slice(start, end + 1)) as Partial<GcMemoryInfo>;
    return {
      gcBytes: parsed.gcBytes ?? 0,
      mallocBytes: parsed.mallocBytes ?? 0,
      minorGCCount: parsed.minorGCCount ?? 0,
      majorGCCount: parsed.majorGCCount ?? 0,
    };
  } finally {
    GLib.unlink(path);
  }
}

function readJsMemory(): JsMemorySnapshot {
  const gc = readMemoryInfo();
  return {
    gcHeapKb: round(gc.gcBytes / 1024, 1),
    mallocKb: round(gc.mallocBytes / 1024, 1),
  };
}

function diffJsMemory(after: JsMemorySnapshot, before: JsMemorySnapshot): JsMemorySnapshot {
  return {
    gcHeapKb: round(after.gcHeapKb - before.gcHeapKb, 1),
    mallocKb: round(after.mallocKb - before.mallocKb, 1),
  };
}

function settleGc(): void {
  System.gc();
  System.gc();
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function runAttachAndDestroy(env: ReturnType<typeof createBenchEnvironment>): void {
  const ext = attachExtension(env);
  ext.destroy();
}

function measureEnabledIdle(env: ReturnType<typeof createBenchEnvironment>): JsMemorySnapshot {
  const ext = attachExtension(env);
  settleGc();
  const snapshot = readJsMemory();
  const registered = env.registeredKeybindings.size;
  if (registered !== keybindings.length) {
    throw new Error(`Expected ${keybindings.length} registered keybindings, found ${registered}`);
  }
  ext.destroy();
  return snapshot;
}

/**
 * Isolates Gnomeethyst's live idle footprint from both the fake Shell host and
 * one-time lazy JS bytecode parsing by building the host first, running a warmup
 * enable/destroy cycle in its own stack frame, and measuring enabled state in a
 * separate frame so SpiderMonkey stack scanning cannot pin destroyed objects.
 */
function measureIdleMemory(windowCount: number): IdleMemorySample {
  const env = createBenchEnvironment(windowCount, 1);

  runAttachAndDestroy(env);
  readJsMemory();
  readJsMemory();

  settleGc();
  const beforeEnable = readJsMemory();
  const enabledIdle = measureEnabledIdle(env);

  settleGc();
  const afterDestroy = readJsMemory();

  const remaining = env.registeredKeybindings.size;
  if (remaining !== 0) {
    throw new Error(`Leaked ${remaining} keybindings after destroy()`);
  }

  return {
    windowCount,
    beforeEnable,
    enabledIdle,
    idleDelta: diffJsMemory(enabledIdle, beforeEnable),
    afterDestroyDelta: diffJsMemory(afterDestroy, beforeEnable),
  };
}

/**
 * Measures real single-tick compositor latency (batchSize = 1) so GC pauses and
 * tail latency spikes are never smeared out by batch averaging.
 */
function measureTick(
  name: string,
  env: ReturnType<typeof createBenchEnvironment>,
  fn: () => number,
  options: {
    warmup: number;
    samples: number;
    verifyFfi?: (counts: FfiCounts) => void;
  },
): TickBenchmarkResult {
  let sink = 0;
  for (let i = 0; i < options.warmup; i += 1) {
    sink += fn();
  }

  // Record exact deterministic Shell/GLib FFI call counts for one representative op.
  env.resetFfi();
  sink += fn();
  const ffiPerOp = env.snapshotFfi();
  options.verifyFfi?.(ffiPerOp);

  settleGc();
  const memBefore = readMemoryInfo();
  const durations = new Float64Array(options.samples);

  for (let i = 0; i < options.samples; i += 1) {
    const start = GLib.get_monotonic_time();
    sink += fn();
    durations[i] = GLib.get_monotonic_time() - start;
  }

  const memAfter = readMemoryInfo();
  if (sink === Number.NEGATIVE_INFINITY) {
    print('unreachable');
  }

  const sorted = Array.from(durations).sort((a, b) => a - b);
  let totalUs = 0;
  for (let i = 0; i < durations.length; i += 1) {
    totalUs += durations[i] ?? 0;
  }

  return {
    name,
    samples: options.samples,
    meanUs: round(totalUs / options.samples, 2),
    p50Us: round(percentile(sorted, 50), 2),
    p95Us: round(percentile(sorted, 95), 2),
    p99Us: round(percentile(sorted, 99), 2),
    maxUs: round(sorted[sorted.length - 1] ?? 0, 2),
    ffiPerOp,
    minorGCs: Math.max(0, memAfter.minorGCCount - memBefore.minorGCCount),
    majorGCs: Math.max(0, memAfter.majorGCCount - memBefore.majorGCCount),
  };
}

/**
 * Measures sub-microsecond pure functions via batching to overcome 1us clock
 * quantization. Deliberately reports only mean/p50 and Ops/s (never batch-averaged p99).
 */
function measureMicro(
  name: string,
  fn: () => number,
  options: { warmup: number; samples: number; batchSize: number },
): MicroBenchmarkResult {
  let sink = 0;
  for (let i = 0; i < options.warmup; i += 1) {
    sink += fn();
  }

  const batchMeans = new Float64Array(options.samples);
  for (let s = 0; s < options.samples; s += 1) {
    const start = GLib.get_monotonic_time();
    for (let b = 0; b < options.batchSize; b += 1) {
      sink += fn();
    }
    batchMeans[s] = (GLib.get_monotonic_time() - start) / options.batchSize;
  }

  if (sink === Number.NEGATIVE_INFINITY) {
    print('unreachable');
  }

  const sorted = Array.from(batchMeans).sort((a, b) => a - b);
  let totalMean = 0;
  for (let i = 0; i < batchMeans.length; i += 1) {
    totalMean += batchMeans[i] ?? 0;
  }
  const meanUs = totalMean / options.samples;

  return {
    name,
    ops: options.samples * options.batchSize,
    meanUs: round(meanUs, 3),
    p50Us: round(percentile(sorted, 50), 3),
    opsPerSec: meanUs > 0 ? Math.round(1_000_000 / meanUs) : 0,
  };
}

/**
 * Runs a two-checkpoint window lifecycle soak so JIT compilation and SpiderMonkey's
 * dynamic nursery stabilize before measuring retained memory slope (bytes/cycle).
 */
function runSoakBenchmark(
  warmupCycles: number,
  checkpoint1Cycles: number,
  measuredCycles: number,
): SoakResult {
  const env = createBenchEnvironment(2, 1);
  const ext = attachExtension(env);
  let nextSeq = 100;

  const runCycle = (): void => {
    const win = env.createWindow(nextSeq, 0);
    nextSeq += 1;
    env.windows.push(win);
    env.display.emit('window-created', win);
    env.flush();

    env.display.focus_window = win;
    ext.controller.swapFocusedWithMain();
    env.flush();
    ext.controller.toggleFloat();
    env.flush();
    ext.controller.toggleFloat();
    env.flush();

    const idx = env.windows.indexOf(win);
    if (idx >= 0) env.windows.splice(idx, 1);
    env.display.focus_window = env.windows[0] ?? null;
    win.emit('unmanaged');
    env.flush();

    if (win.handlers.size !== 0) {
      throw new Error(`Leaked ${win.handlers.size} signal handlers on unmanaged window`);
    }
  };

  for (let i = 0; i < warmupCycles + checkpoint1Cycles; i += 1) runCycle();

  settleGc();
  const cp1 = readMemoryInfo();
  const start = GLib.get_monotonic_time();

  for (let i = 0; i < measuredCycles; i += 1) runCycle();

  const elapsedUs = GLib.get_monotonic_time() - start;
  const during = readMemoryInfo();
  settleGc();
  const cp2 = readMemoryInfo();

  const watchedBeforeDestroy = env.windows.reduce((sum, w) => sum + w.handlers.size, 0);
  if (watchedBeforeDestroy === 0) {
    throw new Error('Expected surviving windows to be watched before destroy()');
  }

  ext.destroy();
  const leakedWindowHandlers = env.windows.reduce((sum, w) => sum + w.handlers.size, 0);
  if (leakedWindowHandlers !== 0) {
    throw new Error(`Leaked ${leakedWindowHandlers} signal handlers after destroy()`);
  }

  const gcDeltaBytes = cp2.gcBytes - cp1.gcBytes;
  const mallocDeltaBytes = cp2.mallocBytes - cp1.mallocBytes;

  return {
    warmupCycles,
    checkpoint1Cycles,
    measuredCycles,
    totalMs: round(elapsedUs / 1000, 1),
    meanUsPerCycle: round(elapsedUs / measuredCycles, 2),
    gcHeapDeltaKb: round(gcDeltaBytes / 1024, 1),
    mallocDeltaKb: round(mallocDeltaBytes / 1024, 1),
    gcBytesPerCycle: round(gcDeltaBytes / measuredCycles, 2),
    mallocBytesPerCycle: round(mallocDeltaBytes / measuredCycles, 2),
    minorGCs: Math.max(0, during.minorGCCount - cp1.minorGCCount),
    majorGCs: Math.max(0, during.majorGCCount - cp1.majorGCCount),
    leakedWindowHandlers,
  };
}

function runSuite(): BenchReport {
  // 1. Measure isolated idle memory before hot loops warm unrelated paths.
  const idleMemory: IdleMemorySample[] = [measureIdleMemory(6), measureIdleMemory(50)];
  const processMemory = readProcessMemory();

  // 2. Two-checkpoint lifecycle soak before tight microbenchmarks expand SpiderMonkey's nursery.
  const soak = runSoakBenchmark(1000, 5000, 15000);

  // 3. Single-tick compositor benchmarks (batchSize = 1) with deterministic FFI counters.
  const tickBenchmarks: TickBenchmarkResult[] = [];

  const steadyEnv = createBenchEnvironment(6, 1);
  const steadyExt = attachExtension(steadyEnv);
  tickBenchmarks.push(
    measureTick(
      'reflow: steady-state no-op (6 windows)',
      steadyEnv,
      () => {
        steadyExt.controller.reflow();
        return steadyEnv.windows.length;
      },
      {
        warmup: 500,
        samples: 2000,
        verifyFfi: (c) => {
          if (c.frameWrites !== 0) {
            throw new Error(`Expected 0 frameWrites on steady-state no-op, got ${c.frameWrites}`);
          }
        },
      },
    ),
  );
  steadyExt.destroy();

  const toggleLayouts: readonly [LayoutKey, LayoutKey] = ['tall', 'wide'];

  const active6Env = createBenchEnvironment(6, 1);
  const active6Ext = attachExtension(active6Env);
  let toggleIdx6 = 0;
  tickBenchmarks.push(
    measureTick(
      'selectLayout: active switch (6 windows)',
      active6Env,
      () => {
        toggleIdx6 = 1 - toggleIdx6;
        active6Ext.controller.selectLayout(toggleLayouts[toggleIdx6] ?? 'tall');
        active6Env.flush();
        return active6Env.windows[0]?.frame.width ?? 0;
      },
      {
        warmup: 500,
        samples: 2000,
        verifyFfi: (c) => {
          if (c.frameWrites === 0) {
            throw new Error('Expected active layout switch to issue move_resize_frame calls');
          }
        },
      },
    ),
  );
  active6Ext.destroy();

  const active12Env = createBenchEnvironment(12, 2);
  const active12Ext = attachExtension(active12Env);
  let toggleIdx12 = 0;
  tickBenchmarks.push(
    measureTick(
      'selectLayout: active switch (12 windows, 2 monitors)',
      active12Env,
      () => {
        toggleIdx12 = 1 - toggleIdx12;
        active12Ext.controller.selectLayout(toggleLayouts[toggleIdx12] ?? 'tall');
        active12Env.flush();
        return active12Env.windows[0]?.frame.width ?? 0;
      },
      {
        warmup: 400,
        samples: 1500,
        verifyFfi: (c) => {
          if (c.frameWrites === 0) {
            throw new Error('Expected multi-monitor switch to issue move_resize_frame calls');
          }
        },
      },
    ),
  );
  active12Ext.destroy();

  const burstEnv = createBenchEnvironment(6, 1);
  const burstExt = attachExtension(burstEnv);
  const burstWin = burstEnv.windows[0];
  tickBenchmarks.push(
    measureTick(
      'signals: 1,000-event burst coalescing',
      burstEnv,
      () => {
        for (let i = 0; i < 1000; i += 1) {
          burstWin?.emit(i % 2 === 0 ? 'position-changed' : 'size-changed');
        }
        return burstEnv.flush();
      },
      {
        warmup: 50,
        samples: 200,
        verifyFfi: (c) => {
          // One monitor reflow = 1 list_windows + 1 getWorkAreaForMonitor = 2 queries.
          if (c.queries !== 2) {
            throw new Error(
              `Expected burst flush to execute exactly 1 reflow (2 queries), got ${c.queries}`,
            );
          }
        },
      },
    ),
  );
  burstExt.destroy();

  // 3. Sub-microsecond pure-engine microbenchmarks (batched).
  const microBenchmarks: MicroBenchmarkResult[] = [];

  const layoutIds = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];
  const ultrawide: Rect = { x: 0, y: 32, width: 2560, height: 1408 };
  const allLayouts = DEFAULT_LAYOUT_CYCLE.map((key) => getLayout(key));
  microBenchmarks.push(
    measureMicro(
      'layouts: all 6 layouts (6 windows)',
      () => {
        let total = 0;
        for (const layout of allLayouts) {
          total += layout.assign(layoutIds, ultrawide, DEFAULT_LAYOUT_STATE).size;
        }
        return total;
      },
      { warmup: 400, samples: 100, batchSize: 100 },
    ),
  );

  const sampleRects = Array.from(
    getLayout('tall')
      .assign(
        Array.from({ length: 12 }, (_, i) => `w${i}`),
        ultrawide,
        DEFAULT_LAYOUT_STATE,
      )
      .values(),
  );
  const gaps = { innerGap: 8, outerGap: 8 };
  microBenchmarks.push(
    measureMicro(
      'frameApplier: computeWindowFrame (12 tiles)',
      () => {
        let sum = 0;
        for (const rect of sampleRects) {
          sum += computeWindowFrame(rect, ultrawide, gaps).width;
        }
        return sum;
      },
      { warmup: 500, samples: 100, batchSize: 250 },
    ),
  );

  const existing24 = Array.from({ length: 24 }, (_, i) => `w${24 - i}`);
  const visible24 = Array.from({ length: 24 }, (_, i) => `w${i + 2}`);
  microBenchmarks.push(
    measureMicro(
      'windowOrder: reconcileWindowOrder (24 windows)',
      () => reconcileWindowOrder(existing24, visible24).length,
      { warmup: 500, samples: 100, batchSize: 250 },
    ),
  );

  return {
    runtime: formatGjsVersion(System.version),
    processMemory,
    idleMemory,
    tickBenchmarks,
    microBenchmarks,
    soak,
  };
}

function formatSigned(value: number, digits = 1): string {
  const fixed = value.toFixed(digits);
  return `${value > 0 ? '+' : ''}${fixed}`;
}

function formatFfiBreakdown(c: FfiCounts): string {
  return `${c.total} (${c.timers}t/${c.frameReads}r/${c.frameWrites}w/${c.queries}q)`;
}

function formatMarkdown(report: BenchReport): string {
  const lines = [
    `## Gnomeethyst GJS Benchmarks (\`${report.runtime}\`)`,
    '',
    '### Idle Memory Footprint (isolated from Shell host, post-GC)',
    '',
    '| Managed Windows | Idle Delta: GC Heap (KiB) | Idle Delta: JS Malloc (KiB) | Post-`destroy()` GC Delta (KiB) | Post-`destroy()` Malloc Delta (KiB) |',
    '| ---: | ---: | ---: | ---: | ---: |',
    ...report.idleMemory.map(
      (m) =>
        `| ${m.windowCount} | ${formatSigned(m.idleDelta.gcHeapKb)} | ${formatSigned(m.idleDelta.mallocKb)} | ${formatSigned(m.afterDestroyDelta.gcHeapKb)} | ${formatSigned(m.afterDestroyDelta.mallocKb)} |`,
    ),
    '',
    '### Compositor-Tick Latency & Shell FFI Calls (single-op, unbatched)',
    '',
    '| Scenario | Mean (µs) | p50 (µs) | p95 (µs) | p99 (µs) | Max (µs) | Shell FFI / op (`t`/`r`/`w`/`q`) | GCs (m/M) |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.tickBenchmarks.map(
      (b) =>
        `| ${b.name} | ${b.meanUs.toFixed(2)} | ${b.p50Us.toFixed(2)} | ${b.p95Us.toFixed(2)} | ${b.p99Us.toFixed(2)} | ${b.maxUs.toFixed(2)} | ${formatFfiBreakdown(b.ffiPerOp)} | ${b.minorGCs}/${b.majorGCs} |`,
    ),
    '',
    '_FFI legend: `t` = GLib timer calls (`setTimeout`/`clearTimeout`), `r` = `get_frame_rect`, `w` = `move_resize_frame`/`unmaximize`, `q` = workspace/monitor queries._',
    '',
    '### Pure Engine Throughput (batched)',
    '',
    '| Microbenchmark | Mean (µs/op) | p50 (µs/op) | Ops/s |',
    '| --- | ---: | ---: | ---: |',
    ...report.microBenchmarks.map(
      (b) =>
        `| ${b.name} | ${b.meanUs.toFixed(3)} | ${b.p50Us.toFixed(3)} | ${b.opsPerSec.toLocaleString('en-US')} |`,
    ),
    '',
    '### Long-Session Lifecycle Soak (two-checkpoint leak slope)',
    '',
    `- **Measured window**: ${report.soak.measuredCycles.toLocaleString('en-US')} create/tile/swap/float/close cycles (after ${(report.soak.warmupCycles + report.soak.checkpoint1Cycles).toLocaleString('en-US')} warmup cycles)`,
    `- **Duration**: ${report.soak.totalMs} ms (${report.soak.meanUsPerCycle} µs/cycle)`,
    `- **Retained GC heap slope**: ${formatSigned(report.soak.gcBytesPerCycle, 2)} B/cycle (${formatSigned(report.soak.gcHeapDeltaKb)} KiB over ${report.soak.measuredCycles.toLocaleString('en-US')} cycles)`,
    `- **Retained malloc slope**: ${formatSigned(report.soak.mallocBytesPerCycle, 2)} B/cycle (${formatSigned(report.soak.mallocDeltaKb)} KiB over ${report.soak.measuredCycles.toLocaleString('en-US')} cycles)`,
    `- **GCs during soak**: ${report.soak.minorGCs} minor, ${report.soak.majorGCs} major | **Leaked window handlers**: ${report.soak.leakedWindowHandlers}`,
    `- **Idle GJS process memory (baseline context)**: RssAnon ${report.processMemory.rssAnonKb} KiB, VmRSS ${report.processMemory.vmRssKb} KiB`,
  ];
  return lines.join('\n');
}

function formatTerminal(report: BenchReport): string {
  const pad = (value: string, width: number, right = false) =>
    right ? value.padStart(width) : value.padEnd(width);
  const tickWidth = Math.max(28, ...report.tickBenchmarks.map((b) => b.name.length));
  const microWidth = Math.max(28, ...report.microBenchmarks.map((b) => b.name.length));

  const tickHeader = [
    pad('Compositor-Tick Scenario (single-op)', tickWidth),
    pad('Mean', 8, true),
    pad('p50', 8, true),
    pad('p95', 8, true),
    pad('p99', 8, true),
    pad('Max', 8, true),
    pad('FFI (t/r/w/q)', 22, true),
    pad('GC(m/M)', 9, true),
  ].join('  ');

  const tickRows = report.tickBenchmarks.map((b) =>
    [
      pad(b.name, tickWidth),
      pad(b.meanUs.toFixed(1), 8, true),
      pad(b.p50Us.toFixed(1), 8, true),
      pad(b.p95Us.toFixed(1), 8, true),
      pad(b.p99Us.toFixed(1), 8, true),
      pad(b.maxUs.toFixed(1), 8, true),
      pad(formatFfiBreakdown(b.ffiPerOp), 22, true),
      pad(`${b.minorGCs}/${b.majorGCs}`, 9, true),
    ].join('  '),
  );

  const microHeader = [
    pad('Pure Engine Microbenchmark (batched)', microWidth),
    pad('Mean µs', 10, true),
    pad('p50 µs', 10, true),
    pad('Ops/s', 12, true),
  ].join('  ');

  const microRows = report.microBenchmarks.map((b) =>
    [
      pad(b.name, microWidth),
      pad(b.meanUs.toFixed(3), 10, true),
      pad(b.p50Us.toFixed(3), 10, true),
      pad(b.opsPerSec.toLocaleString('en-US'), 12, true),
    ].join('  '),
  );

  return [
    `Gnomeethyst Benchmarks (${report.runtime})`,
    '='.repeat(tickHeader.length),
    'Idle Memory Footprint (isolated from Shell host, post-GC):',
    ...report.idleMemory.map(
      (m) =>
        `  ${String(m.windowCount).padStart(2)} windows: idle delta gcHeap ${formatSigned(m.idleDelta.gcHeapKb)} KiB, malloc ${formatSigned(m.idleDelta.mallocKb)} KiB | post-destroy gcHeap ${formatSigned(m.afterDestroyDelta.gcHeapKb)} KiB, malloc ${formatSigned(m.afterDestroyDelta.mallocKb)} KiB`,
    ),
    '',
    `${tickHeader}  (µs)`,
    '-'.repeat(tickHeader.length),
    ...tickRows,
    '',
    microHeader,
    '-'.repeat(microHeader.length),
    ...microRows,
    '',
    `Soak (${report.soak.measuredCycles.toLocaleString('en-US')} cycles after ${(report.soak.warmupCycles + report.soak.checkpoint1Cycles).toLocaleString('en-US')} warmup):`,
    `  time: ${report.soak.totalMs} ms (${report.soak.meanUsPerCycle} µs/cycle)`,
    `  retained slope (post-GC): gcHeap ${formatSigned(report.soak.gcBytesPerCycle, 2)} B/cycle (${formatSigned(report.soak.gcHeapDeltaKb)} KiB), malloc ${formatSigned(report.soak.mallocBytesPerCycle, 2)} B/cycle (${formatSigned(report.soak.mallocDeltaKb)} KiB)`,
    `  GCs: ${report.soak.minorGCs} minor, ${report.soak.majorGCs} major | leaked handlers: ${report.soak.leakedWindowHandlers} | idle GJS process: RssAnon ${report.processMemory.rssAnonKb} KiB, VmRSS ${report.processMemory.vmRssKb} KiB`,
  ].join('\n');
}

const args = new Set(System.programArgs);
const report = runSuite();

if (args.has('--json')) {
  print(JSON.stringify(report, null, 2));
} else if (args.has('--markdown')) {
  print(formatMarkdown(report));
} else {
  print(formatTerminal(report));
}
