import GLib from 'gi://GLib';
import System from 'system';
import { DEFAULT_LAYOUT_CYCLE, getLayout } from '../layouts/registry';
import { DEFAULT_LAYOUT_STATE, type LayoutKey, type Rect } from '../layouts/types';
import { GnomeethystSettings, type SettingsBackend } from '../settings';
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

type TimingResult = {
  name: string;
  ops: number;
  meanUs: number;
  p50Us: number;
  p95Us: number;
  p99Us: number;
  opsPerSec: number;
  minorGCs: number;
  majorGCs: number;
  minorGCsPer1kOps: number;
};

type SoakResult = {
  name: string;
  cycles: number;
  totalMs: number;
  meanUsPerCycle: number;
  gcBytesDeltaKb: number;
  mallocBytesDeltaKb: number;
  rssDeltaKb: number;
  minorGCs: number;
  majorGCs: number;
  leakedWindowHandlers: number;
};

type MemorySnapshot = {
  gcHeapKb: number;
  mallocKb: number;
  rssAnonKb: number;
  vmRssKb: number;
};

type IdleMemoryResult = {
  windowCount: number;
  baseline: MemorySnapshot;
  idle: MemorySnapshot;
  idleDelta: MemorySnapshot;
  afterDestroyDelta: MemorySnapshot;
};

type BenchReport = {
  runtime: string;
  idleMemory: IdleMemoryResult;
  benchmarks: TimingResult[];
  soak: SoakResult;
};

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

class BenchWindow extends BenchEmitter implements ReflowWindow {
  windowType = 0;
  minimized = false;
  maximizedHorizontally = false;
  maximizedVertically = false;
  frame: Rect = { x: 0, y: 0, width: 400, height: 300 };

  constructor(
    private readonly sequence: number,
    readonly monitor = 0,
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
    this.maximizedHorizontally = false;
    this.maximizedVertically = false;
  }

  move_resize_frame(_userOp: boolean, x: number, y: number, width: number, height: number): void {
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

function createBenchHarness(windowCount: number, monitorCount = 1) {
  const monitors = Array.from({ length: monitorCount }, (_, index) => ({
    index,
    workArea: { x: index * 1920, y: 32, width: 1920, height: 1048 },
  }));
  const display = Object.assign(new BenchEmitter(), { focus_window: null as BenchWindow | null });
  const workspaceManager = new BenchEmitter();
  const windowManager = new BenchEmitter();
  const layoutManager = new BenchEmitter();

  const windows: BenchWindow[] = Array.from(
    { length: windowCount },
    (_, i) => new BenchWindow(i + 1, i % monitorCount),
  );
  display.focus_window = windows[0] ?? null;

  let nextTimerId = 1;
  const timers = new Map<number, () => void>();
  const settingsBackend = new BenchSettingsBackend();
  const settings = new GnomeethystSettings(settingsBackend as unknown as SettingsBackend);

  const host: ReflowHost<BenchWindow> = {
    display,
    workspaceManager: Object.assign(workspaceManager, {
      get_active_workspace: () => ({ list_windows: () => windows }),
      get_active_workspace_index: () => 0,
    }),
    windowManager,
    layoutManager: Object.assign(layoutManager, {
      monitors: monitors.map(({ index }) => ({ index })),
      primaryIndex: 0,
      getWorkAreaForMonitor: (index: number) =>
        monitors[index]?.workArea ?? { x: 0, y: 0, width: 1920, height: 1080 },
    }),
    normalWindowType: 0,
    isOverviewVisible: () => false,
    getWindowActors: () => windows.map((metaWindow) => ({ metaWindow })),
    activateWindow: (win) => {
      display.focus_window = win;
    },
    notify: () => {},
    setTimeout: (_ms, cb) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, cb);
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
  };

  const controller = new ReflowController(settings, host);
  controller.enable();

  const flush = (): void => {
    const pending = [...timers.entries()];
    timers.clear();
    for (const [, cb] of pending) cb();
  };
  flush();

  return { controller, display, settings, windows, timers, flush };
}

function formatGjsVersion(version: number): string {
  const major = Math.floor(version / 10000);
  const minor = Math.floor((version % 10000) / 100);
  const patch = version % 100;
  return `gjs ${major}.${minor}.${patch}`;
}

const utf8Decoder = new TextDecoder();

function readProcessMemoryKb(): { vmRssKb: number; rssAnonKb: number } {
  const [ok, bytes] = GLib.file_get_contents('/proc/self/status');
  if (!ok) return { vmRssKb: 0, rssAnonKb: 0 };
  const text = utf8Decoder.decode(bytes);
  return {
    vmRssKb: Number(text.match(/^VmRSS:\s+(\d+)\s+kB/m)?.[1] ?? 0),
    rssAnonKb: Number(text.match(/^RssAnon:\s+(\d+)\s+kB/m)?.[1] ?? 0),
  };
}

function readRssKb(): number {
  return readProcessMemoryKb().vmRssKb;
}

function readMemorySnapshot(): MemorySnapshot {
  const gc = readMemoryInfo();
  const proc = readProcessMemoryKb();
  return {
    gcHeapKb: round(gc.gcBytes / 1024, 1),
    mallocKb: round(gc.mallocBytes / 1024, 1),
    rssAnonKb: proc.rssAnonKb,
    vmRssKb: proc.vmRssKb,
  };
}

function diffMemorySnapshot(after: MemorySnapshot, before: MemorySnapshot): MemorySnapshot {
  return {
    gcHeapKb: round(after.gcHeapKb - before.gcHeapKb, 1),
    mallocKb: round(after.mallocKb - before.mallocKb, 1),
    rssAnonKb: after.rssAnonKb - before.rssAnonKb,
    vmRssKb: after.vmRssKb - before.vmRssKb,
  };
}

function measureIdleMemory(windowCount: number): IdleMemoryResult {
  // Prime snapshot helpers so one-time setup is excluded from the extension's idle delta.
  readMemorySnapshot();

  settleGc();
  const baseline = readMemorySnapshot();

  let harness: ReturnType<typeof createBenchHarness> | null = createBenchHarness(windowCount, 1);
  settleGc();
  const idle = readMemorySnapshot();
  const liveCount = harness.windows.length;
  if (liveCount !== windowCount) {
    throw new Error(`Expected ${windowCount} live windows, found ${liveCount}`);
  }

  harness.controller.destroy();
  harness = null;
  settleGc();
  const afterDestroy = readMemorySnapshot();

  return {
    windowCount,
    baseline,
    idle,
    idleDelta: diffMemorySnapshot(idle, baseline),
    afterDestroyDelta: diffMemorySnapshot(afterDestroy, baseline),
  };
}

function readMemoryInfo(): GcMemoryInfo {
  const path = `${GLib.get_tmp_dir()}/gnomeethyst-bench-${GLib.get_monotonic_time()}.json`;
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

function settleGc(): void {
  System.gc();
  System.gc();
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[index] ?? 0;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function measure(
  name: string,
  fn: () => number,
  options: { warmup: number; samples: number; batchSize: number },
): TimingResult {
  let sink = 0;
  for (let i = 0; i < options.warmup; i += 1) {
    sink += fn();
  }

  settleGc();
  const memBefore = readMemoryInfo();
  const perOpSamples: number[] = [];

  for (let s = 0; s < options.samples; s += 1) {
    const start = GLib.get_monotonic_time();
    for (let b = 0; b < options.batchSize; b += 1) {
      sink += fn();
    }
    const elapsedUs = GLib.get_monotonic_time() - start;
    perOpSamples.push(elapsedUs / options.batchSize);
  }

  const memAfter = readMemoryInfo();
  if (sink === Number.NEGATIVE_INFINITY) {
    print('unreachable');
  }

  const sorted = [...perOpSamples].sort((a, b) => a - b);
  const meanUs = perOpSamples.reduce((sum, v) => sum + v, 0) / perOpSamples.length;
  const ops = options.samples * options.batchSize;

  const minorGCs = Math.max(0, memAfter.minorGCCount - memBefore.minorGCCount);
  const majorGCs = Math.max(0, memAfter.majorGCCount - memBefore.majorGCCount);

  return {
    name,
    ops,
    meanUs: round(meanUs, 2),
    p50Us: round(percentile(sorted, 50), 2),
    p95Us: round(percentile(sorted, 95), 2),
    p99Us: round(percentile(sorted, 99), 2),
    opsPerSec: meanUs > 0 ? Math.round(1_000_000 / meanUs) : 0,
    minorGCs,
    majorGCs,
    minorGCsPer1kOps: ops > 0 ? round((minorGCs / ops) * 1000, 2) : 0,
  };
}

function runSoakBenchmark(cycles: number): SoakResult {
  const h = createBenchHarness(2, 1);
  let nextSeq = 100;

  const runCycle = (): void => {
    const win = new BenchWindow(nextSeq, 0);
    nextSeq += 1;
    h.windows.push(win);
    h.display.emit('window-created', win);
    h.flush();

    h.display.focus_window = win;
    h.controller.swapFocusedWithMain();
    h.flush();
    h.controller.toggleFloat();
    h.flush();
    h.controller.toggleFloat();
    h.flush();

    const idx = h.windows.indexOf(win);
    if (idx >= 0) h.windows.splice(idx, 1);
    h.display.focus_window = h.windows[0] ?? null;
    win.emit('unmanaged');
    h.flush();

    if (win.handlers.size !== 0) {
      throw new Error(`Leaked ${win.handlers.size} signal handlers on unmanaged window`);
    }
  };

  for (let i = 0; i < 300; i += 1) runCycle();

  settleGc();
  const memBefore = readMemoryInfo();
  const rssBefore = readRssKb();
  const start = GLib.get_monotonic_time();

  for (let i = 0; i < cycles; i += 1) runCycle();

  const elapsedUs = GLib.get_monotonic_time() - start;
  const memDuring = readMemoryInfo();
  settleGc();
  const memAfter = readMemoryInfo();
  const rssAfter = readRssKb();

  const leakedWindowHandlers = h.windows.reduce((sum, w) => sum + w.handlers.size, 0);
  h.controller.destroy();
  const remainingAfterDestroy = h.windows.reduce((sum, w) => sum + w.handlers.size, 0);
  if (remainingAfterDestroy !== 0) {
    throw new Error(`Leaked ${remainingAfterDestroy} signal handlers after destroy()`);
  }

  // Assert baseline window handlers were properly tracked (each surviving window has signals before destroy).
  if (leakedWindowHandlers === 0) {
    throw new Error('Expected surviving windows to be watched before destroy()');
  }

  return {
    name: `window lifecycle soak (${cycles} create/tile/swap/float/close)`,
    cycles,
    totalMs: round(elapsedUs / 1000, 1),
    meanUsPerCycle: round(elapsedUs / cycles, 2),
    gcBytesDeltaKb: round((memAfter.gcBytes - memBefore.gcBytes) / 1024, 1),
    mallocBytesDeltaKb: round((memAfter.mallocBytes - memBefore.mallocBytes) / 1024, 1),
    rssDeltaKb: rssAfter - rssBefore,
    minorGCs: Math.max(0, memDuring.minorGCCount - memBefore.minorGCCount),
    majorGCs: Math.max(0, memDuring.majorGCCount - memBefore.majorGCCount),
    leakedWindowHandlers: remainingAfterDestroy,
  };
}

function runSuite(): BenchReport {
  // Measure idle memory before hot loops warm the JIT or expand allocator pools.
  const idleMemory = measureIdleMemory(6);
  const benchmarks: TimingResult[] = [];

  // 1. Most frequent background event: steady-state no-op reflow.
  const steady6 = createBenchHarness(6, 1);
  benchmarks.push(
    measure(
      'reflow: steady-state no-op (6 windows)',
      () => {
        steady6.controller.reflow();
        return steady6.windows.length;
      },
      { warmup: 200, samples: 80, batchSize: 40 },
    ),
  );
  steady6.controller.destroy();

  // 2. Active layout switch across 6 windows (1 monitor).
  const active6 = createBenchHarness(6, 1);
  const toggleLayouts: readonly [LayoutKey, LayoutKey] = ['tall', 'wide'];
  let toggleIdx = 0;
  benchmarks.push(
    measure(
      'reflow: active layout switch (6 windows)',
      () => {
        toggleIdx = 1 - toggleIdx;
        active6.settings.currentLayout = toggleLayouts[toggleIdx] ?? 'tall';
        active6.flush();
        return active6.windows[0]?.frame.width ?? 0;
      },
      { warmup: 200, samples: 80, batchSize: 20 },
    ),
  );
  active6.controller.destroy();

  // 3. Active layout switch across 12 windows on 2 monitors.
  const active12 = createBenchHarness(12, 2);
  let toggleIdx12 = 0;
  benchmarks.push(
    measure(
      'reflow: active layout switch (12 windows, 2 monitors)',
      () => {
        toggleIdx12 = 1 - toggleIdx12;
        active12.settings.currentLayout = toggleLayouts[toggleIdx12] ?? 'tall';
        active12.flush();
        return active12.windows[0]?.frame.width ?? 0;
      },
      { warmup: 150, samples: 60, batchSize: 15 },
    ),
  );
  active12.controller.destroy();

  // 4. Signal burst storm coalesced via debounce (1,000 events).
  const burst = createBenchHarness(6, 1);
  const burstWin = burst.windows[0];
  benchmarks.push(
    measure(
      'signals: 1,000-event burst coalescing',
      () => {
        for (let i = 0; i < 1000; i += 1) {
          burstWin?.emit(i % 2 === 0 ? 'position-changed' : 'size-changed');
        }
        burst.flush();
        return burst.timers.size;
      },
      { warmup: 20, samples: 40, batchSize: 2 },
    ),
  );
  burst.controller.destroy();

  // 5. Pure layout computation across all 6 layouts (6 windows).
  const layoutIds = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];
  const ultrawide: Rect = { x: 0, y: 32, width: 2560, height: 1408 };
  const allLayouts = DEFAULT_LAYOUT_CYCLE.map((key) => getLayout(key));
  benchmarks.push(
    measure(
      'layouts: all 6 layouts (6 windows)',
      () => {
        let total = 0;
        for (const layout of allLayouts) {
          total += layout.assign(layoutIds, ultrawide, DEFAULT_LAYOUT_STATE).size;
        }
        return total;
      },
      { warmup: 300, samples: 80, batchSize: 100 },
    ),
  );

  // 6. Frame geometry snapping + gaps (12 tiles).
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
  benchmarks.push(
    measure(
      'frameApplier: computeWindowFrame (12 tiles)',
      () => {
        let sum = 0;
        for (const rect of sampleRects) {
          sum += computeWindowFrame(rect, ultrawide, gaps).width;
        }
        return sum;
      },
      { warmup: 400, samples: 80, batchSize: 200 },
    ),
  );

  // 7. Window order reconciliation (24 windows).
  const existing24 = Array.from({ length: 24 }, (_, i) => `w${24 - i}`);
  const visible24 = Array.from({ length: 24 }, (_, i) => `w${i + 2}`);
  benchmarks.push(
    measure(
      'windowOrder: reconcileWindowOrder (24 windows)',
      () => reconcileWindowOrder(existing24, visible24).length,
      { warmup: 400, samples: 80, batchSize: 200 },
    ),
  );

  // 8. Long-session soak & memory stability check.
  const soak = runSoakBenchmark(5000);

  return {
    runtime: formatGjsVersion(System.version),
    idleMemory,
    benchmarks,
    soak,
  };
}

function formatSignedKb(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`;
}

function formatMarkdown(report: BenchReport): string {
  const mem = report.idleMemory;
  const lines = [
    `## Gnomeethyst GJS Benchmarks (\`${report.runtime}\`)`,
    '',
    `### Idle Memory Footprint (${mem.windowCount} tiled windows, post-GC)`,
    '',
    '| Snapshot | SpiderMonkey GC Heap (KiB) | JS Malloc (KiB) | Private Anon RSS (KiB) | Process VmRSS (KiB) |',
    '| --- | ---: | ---: | ---: | ---: |',
    `| Empty GJS baseline | ${mem.baseline.gcHeapKb.toFixed(1)} | ${mem.baseline.mallocKb.toFixed(1)} | ${mem.baseline.rssAnonKb} | ${mem.baseline.vmRssKb} |`,
    `| Extension idle (${mem.windowCount} windows) | ${mem.idle.gcHeapKb.toFixed(1)} (${formatSignedKb(mem.idleDelta.gcHeapKb)}) | ${mem.idle.mallocKb.toFixed(1)} (${formatSignedKb(mem.idleDelta.mallocKb)}) | ${mem.idle.rssAnonKb} (${formatSignedKb(mem.idleDelta.rssAnonKb)}) | ${mem.idle.vmRssKb} (${formatSignedKb(mem.idleDelta.vmRssKb)}) |`,
    `| Post-\`destroy()\` delta vs baseline | ${formatSignedKb(mem.afterDestroyDelta.gcHeapKb)} | ${formatSignedKb(mem.afterDestroyDelta.mallocKb)} | ${formatSignedKb(mem.afterDestroyDelta.rssAnonKb)} | ${formatSignedKb(mem.afterDestroyDelta.vmRssKb)} |`,
    '',
    '### CPU Latency & GC Pressure',
    '',
    '| Benchmark | Mean (µs) | p50 (µs) | p95 (µs) | p99 (µs) | Ops/s | Minor GCs / 1k ops | Major GCs |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.benchmarks.map(
      (b) =>
        `| ${b.name} | ${b.meanUs.toFixed(2)} | ${b.p50Us.toFixed(2)} | ${b.p95Us.toFixed(2)} | ${b.p99Us.toFixed(2)} | ${b.opsPerSec.toLocaleString('en-US')} | ${b.minorGCsPer1kOps.toFixed(2)} | ${b.majorGCs} |`,
    ),
    '',
    '### Memory & Lifecycle Soak',
    '',
    `- **Scenario**: ${report.soak.name}`,
    `- **Duration**: ${report.soak.totalMs} ms (${report.soak.meanUsPerCycle} µs/cycle)`,
    `- **Retained GC heap delta (post-GC)**: ${report.soak.gcBytesDeltaKb} KiB`,
    `- **Retained malloc delta (post-GC)**: ${report.soak.mallocBytesDeltaKb} KiB`,
    `- **Process RSS delta**: ${report.soak.rssDeltaKb} KiB`,
    `- **GCs triggered**: ${report.soak.minorGCs} minor, ${report.soak.majorGCs} major`,
    `- **Leaked window handlers**: ${report.soak.leakedWindowHandlers}`,
  ];
  return lines.join('\n');
}

function formatTerminal(report: BenchReport): string {
  const pad = (value: string, width: number, right = false) =>
    right ? value.padStart(width) : value.padEnd(width);
  const nameWidth = Math.max(24, ...report.benchmarks.map((b) => b.name.length));
  const mem = report.idleMemory;

  const header = [
    pad('Benchmark', nameWidth),
    pad('Mean µs', 10, true),
    pad('p50 µs', 10, true),
    pad('p95 µs', 10, true),
    pad('p99 µs', 10, true),
    pad('Ops/s', 12, true),
    pad('mGC/1k', 8, true),
    pad('MGC', 5, true),
  ].join('  ');

  const rows = report.benchmarks.map((b) =>
    [
      pad(b.name, nameWidth),
      pad(b.meanUs.toFixed(2), 10, true),
      pad(b.p50Us.toFixed(2), 10, true),
      pad(b.p95Us.toFixed(2), 10, true),
      pad(b.p99Us.toFixed(2), 10, true),
      pad(b.opsPerSec.toLocaleString('en-US'), 12, true),
      pad(b.minorGCsPer1kOps.toFixed(2), 8, true),
      pad(String(b.majorGCs), 5, true),
    ].join('  '),
  );

  return [
    `Gnomeethyst Benchmarks (${report.runtime})`,
    '='.repeat(header.length),
    `Idle Memory (${mem.windowCount} tiled windows, post-GC):`,
    `  baseline:      gcHeap ${mem.baseline.gcHeapKb.toFixed(1)} KiB, malloc ${mem.baseline.mallocKb.toFixed(1)} KiB, RssAnon ${mem.baseline.rssAnonKb} KiB, VmRSS ${mem.baseline.vmRssKb} KiB`,
    `  idle:          gcHeap ${mem.idle.gcHeapKb.toFixed(1)} KiB (${formatSignedKb(mem.idleDelta.gcHeapKb)}), malloc ${mem.idle.mallocKb.toFixed(1)} KiB (${formatSignedKb(mem.idleDelta.mallocKb)}), RssAnon ${mem.idle.rssAnonKb} KiB (${formatSignedKb(mem.idleDelta.rssAnonKb)}), VmRSS ${mem.idle.vmRssKb} KiB (${formatSignedKb(mem.idleDelta.vmRssKb)})`,
    `  after destroy: gcHeap ${formatSignedKb(mem.afterDestroyDelta.gcHeapKb)} KiB, malloc ${formatSignedKb(mem.afterDestroyDelta.mallocKb)} KiB, RssAnon ${formatSignedKb(mem.afterDestroyDelta.rssAnonKb)} KiB, VmRSS ${formatSignedKb(mem.afterDestroyDelta.vmRssKb)} KiB`,
    '',
    header,
    '-'.repeat(header.length),
    ...rows,
    '',
    `Soak: ${report.soak.name}`,
    `  time: ${report.soak.totalMs} ms (${report.soak.meanUsPerCycle} µs/cycle)`,
    `  retained delta (post-GC): gcBytes ${report.soak.gcBytesDeltaKb} KiB, malloc ${report.soak.mallocBytesDeltaKb} KiB, RSS ${report.soak.rssDeltaKb} KiB`,
    `  GCs triggered: ${report.soak.minorGCs} minor, ${report.soak.majorGCs} major | leaked handlers: ${report.soak.leakedWindowHandlers}`,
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
