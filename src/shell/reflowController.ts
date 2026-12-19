import type Meta from 'gi://Meta';
import { getLayout } from '../layouts/registry';
import type { LayoutKey, Rect } from '../layouts/types';
import type { GnomeethystSettings, SettingsBackend } from '../settings';
import {
  nextIdInOrder,
  reconcileWindowOrder,
  swapInOrder,
  swapWithMain,
} from '../state/windowOrder';
import { WorkspaceStateStore } from '../state/workspaceState';
import {
  commitWindowFrame,
  computeWindowFrame,
  type FrameApplicableWindow,
  framesNearlyEqual,
} from './frameApplier';
import { type SignalEmitter, SignalStore } from './signalStore';
import { type FilterableWindow, shouldManageWindow, windowId } from './windowFilters';

const REFLOW_DEBOUNCE_MS = 80;
const MAIN_PANE_RATIO_STEP = 0.05;
const MAX_SETTLE_ATTEMPTS = 2;
const MAX_TOTAL_ATTEMPTS = 3;

const REFLOW_SETTINGS_KEYS = [
  'tiling-enabled',
  'current-layout',
  'main-pane-ratio',
  'main-pane-count',
  'inner-gap',
  'outer-gap',
] as const;

export type ReflowWindow = FrameApplicableWindow &
  FilterableWindow &
  SignalEmitter &
  Pick<Meta.Window, 'get_stable_sequence' | 'get_monitor' | 'raise'>;

export type ReflowWorkspace<TWindow extends ReflowWindow = ReflowWindow> = {
  list_windows(): TWindow[];
};

export type ReflowHost<TWindow extends ReflowWindow = ReflowWindow> = {
  display: SignalEmitter & { readonly focus_window: TWindow | null };
  workspaceManager: SignalEmitter & {
    get_active_workspace(): ReflowWorkspace<TWindow>;
    get_active_workspace_index(): number;
  };
  windowManager: SignalEmitter;
  layoutManager: SignalEmitter & {
    readonly monitors: ReadonlyArray<{ readonly index: number }>;
    readonly primaryIndex: number;
    getWorkAreaForMonitor(index: number): Rect;
  };
  normalWindowType: Meta.WindowType;
  isOverviewVisible(): boolean;
  getWindowActors(): ReadonlyArray<{ readonly metaWindow: TWindow | null }>;
  activateWindow(window: TWindow): void;
  notify(title: string, body: string): void;
  setTimeout(ms: number, callback: () => void): number;
  clearTimeout(id: number): void;
};

type AppliedAttempt = {
  target: Rect;
  lastFrame: Rect;
  attempts: number;
};

type FocusedScopeContext<TWindow extends ReflowWindow> = {
  focused: TWindow | null;
  focusedId: string | undefined;
  workspaceIndex: number;
  monitorIndex: number;
  orderedIds: string[];
  windows: TWindow[];
};

function copyRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function rectsEqual(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * Coordinates GNOME Shell window events with the pure layout engine.
 *
 * Reflow is pull-based and coalesced: bursts of window signals share a single
 * pending timer and each reflow queries GNOME's current visible windows.
 */
export class ReflowController<
  TWindow extends ReflowWindow = Meta.Window,
  TSettings extends SettingsBackend = SettingsBackend,
> {
  private readonly signals = new SignalStore();
  private readonly state = new WorkspaceStateStore();
  private readonly lastApplied = new Map<string, AppliedAttempt>();
  private reflowTimerId = 0;
  private applyingFrames = false;
  private inGrabOp = false;
  private layoutChangedCallback: ((layoutName: string, enabled: boolean) => void) | null = null;
  private lastEmittedLayout = '';
  private lastEmittedEnabled: boolean | null = null;

  private readonly onScheduleReflow = (): void => {
    this.scheduleReflow();
  };

  private readonly onForceReflow = (): void => {
    this.forceReflow();
  };

  private readonly onSettingsChanged = (): void => {
    this.emitLayoutChanged();
    this.forceReflow();
  };

  private readonly onReflowTimeout = (): void => {
    this.reflowTimerId = 0;
    this.reflow();
  };

  constructor(
    private readonly settings: GnomeethystSettings<TSettings>,
    private readonly host: ReflowHost<TWindow>,
  ) {}

  enable(): void {
    this.signals.connect(this.host.display, 'window-created', (_display, window) => {
      if (window) this.watchWindow(window as TWindow);
      this.scheduleReflow();
    });
    this.signals.connect(this.host.display, 'workareas-changed', this.onForceReflow);
    this.signals.connect(this.host.display, 'grab-op-begin', () => {
      this.inGrabOp = true;
      this.cancelScheduledReflow();
    });
    this.signals.connect(this.host.display, 'grab-op-end', () => {
      this.inGrabOp = false;
      this.forceReflow();
    });
    this.signals.connect(this.host.display, 'window-entered-monitor', this.onScheduleReflow);
    this.signals.connect(this.host.display, 'window-left-monitor', this.onScheduleReflow);
    this.signals.connect(this.host.layoutManager, 'monitors-changed', this.onForceReflow);
    this.signals.connect(
      this.host.workspaceManager,
      'active-workspace-changed',
      this.onForceReflow,
    );
    this.signals.connect(this.host.windowManager, 'minimize', this.onScheduleReflow);
    this.signals.connect(this.host.windowManager, 'unminimize', this.onScheduleReflow);

    for (const key of REFLOW_SETTINGS_KEYS) {
      this.signals.connect(this.settings.settings, `changed::${key}`, this.onSettingsChanged);
    }

    for (const actor of this.host.getWindowActors()) {
      if (actor.metaWindow) this.watchWindow(actor.metaWindow);
    }
    this.forceReflow();
  }

  onLayoutChanged(callback: (layoutName: string, enabled: boolean) => void): void {
    this.layoutChangedCallback = callback;
    this.lastEmittedLayout = '';
    this.lastEmittedEnabled = null;
    this.emitLayoutChanged();
  }

  destroy(): void {
    this.cancelScheduledReflow();
    this.signals.disconnectAll();
    this.lastApplied.clear();
    this.state.reset();
    this.inGrabOp = false;
    this.layoutChangedCallback = null;
    this.lastEmittedLayout = '';
    this.lastEmittedEnabled = null;
  }

  scheduleReflow(): void {
    if (this.applyingFrames || this.inGrabOp || this.reflowTimerId !== 0) return;

    this.reflowTimerId = this.host.setTimeout(REFLOW_DEBOUNCE_MS, this.onReflowTimeout);
  }

  forceReflow(): void {
    this.lastApplied.clear();
    this.scheduleReflow();
  }

  selectLayout(layoutKey: LayoutKey): void {
    this.settings.currentLayout = layoutKey;
    this.emitLayoutChanged();
    this.forceReflow();
  }

  cycleLayout(direction: -1 | 1): void {
    const cycle = this.settings.layoutCycle;
    const currentIndex = cycle.indexOf(this.settings.currentLayout);
    const nextIndex =
      currentIndex === -1
        ? direction > 0
          ? 0
          : cycle.length - 1
        : (currentIndex + direction + cycle.length) % cycle.length;
    const nextLayout = cycle[nextIndex];
    if (nextLayout) this.selectLayout(nextLayout);
  }

  resizeMainPane(delta: number): void {
    const nextRatio = this.settings.layoutState.mainPaneRatio + delta * MAIN_PANE_RATIO_STEP;
    this.settings.mainPaneRatio = Math.round(nextRatio * 100) / 100;
    this.forceReflow();
  }

  changeMainPaneCount(delta: number): void {
    this.settings.mainPaneCount = this.settings.layoutState.mainPaneCount + delta;
    this.forceReflow();
  }

  focusWindow(delta: -1 | 1): void {
    const scope = this.focusedScopeContext();
    if (!scope) return;

    const nextId = nextIdInOrder(scope.orderedIds, scope.focusedId, delta);
    const nextWindow = nextId ? scope.windows.find((w) => windowId(w) === nextId) : undefined;
    if (nextWindow) this.host.activateWindow(nextWindow);
  }

  swapWindow(delta: -1 | 1): void {
    const scope = this.focusedScopeContext();
    if (!scope?.focusedId) return;

    this.state.setOrder(
      scope.workspaceIndex,
      scope.monitorIndex,
      swapInOrder(scope.orderedIds, scope.focusedId, delta),
    );
    this.forceReflow();
  }

  swapFocusedWithMain(): void {
    const scope = this.focusedScopeContext();
    if (!scope?.focusedId) return;

    this.state.setOrder(
      scope.workspaceIndex,
      scope.monitorIndex,
      swapWithMain(scope.orderedIds, scope.focusedId),
    );
    this.forceReflow();
  }

  toggleFloat(): void {
    const focused = this.host.display.focus_window;
    if (!focused || !shouldManageWindow(focused, this.host.normalWindowType)) return;

    const id = windowId(focused);
    this.state.toggleFloating(id);
    this.lastApplied.delete(id);
    this.forceReflow();
  }

  toggleTiling(): void {
    this.settings.tilingEnabled = !this.settings.tilingEnabled;
    this.emitLayoutChanged();
    this.forceReflow();
  }

  displayCurrentLayout(): void {
    const layout = getLayout(this.settings.currentLayout);
    this.host.notify('Gnomeethyst', `${layout.name}${this.settings.tilingEnabled ? '' : ' (off)'}`);
    this.emitLayoutChanged();
  }

  reflow(): void {
    this.emitLayoutChanged();
    if (!this.settings.tilingEnabled || this.inGrabOp) return;

    const monitors = this.host.layoutManager.monitors;
    if (monitors.length === 0) return;

    const workspace = this.host.workspaceManager.get_active_workspace();
    const workspaceIndex = this.host.workspaceManager.get_active_workspace_index();
    const workspaceWindows = workspace.list_windows();

    const layout = getLayout(this.settings.currentLayout);
    const layoutState = this.settings.layoutState;
    const gaps = { innerGap: this.settings.innerGap, outerGap: this.settings.outerGap };
    const focusedWindow = this.host.display.focus_window;
    const focusedId = focusedWindow ? windowId(focusedWindow) : undefined;

    this.applyingFrames = true;
    try {
      for (const monitor of monitors) {
        const monitorIndex = monitor.index;
        const windowsById = new Map<string, TWindow>();
        const visibleIds: string[] = [];

        for (const window of workspaceWindows) {
          if (
            window.get_monitor() !== monitorIndex ||
            !shouldManageWindow(window, this.host.normalWindowType)
          ) {
            continue;
          }
          const id = windowId(window);
          if (this.state.isFloating(id)) continue;
          windowsById.set(id, window);
          visibleIds.push(id);
        }

        const orderedIds = reconcileWindowOrder(
          this.state.getOrder(workspaceIndex, monitorIndex),
          visibleIds,
        );
        this.state.setOrder(workspaceIndex, monitorIndex, orderedIds);

        if (orderedIds.length === 0) continue;

        const workArea = this.host.layoutManager.getWorkAreaForMonitor(monitorIndex);
        const assignments = layout.assign(orderedIds, workArea, layoutState);

        for (const id of orderedIds) {
          const window = windowsById.get(id);
          const rect = assignments.get(id);
          if (!window || !rect) continue;
          this.applyFrameGuarded(id, window, rect, workArea, gaps);
        }

        if (
          layout.key === 'fullscreen' &&
          !this.host.isOverviewVisible() &&
          focusedWindow &&
          focusedId !== undefined &&
          windowsById.has(focusedId)
        ) {
          focusedWindow.raise();
        }
      }
    } finally {
      this.applyingFrames = false;
    }
  }

  /**
   * Prevents Wayland async reflow loops for windows that constrain or round their
   * own geometry (e.g. terminal cell rounding or minimum widths >= 2px from target).
   */
  private applyFrameGuarded(
    id: string,
    window: TWindow,
    rect: Rect,
    workArea: Rect,
    gaps: { innerGap: number; outerGap: number },
  ): void {
    const target = computeWindowFrame(rect, workArea, gaps);
    const frame = window.get_frame_rect();

    if (framesNearlyEqual(frame, target)) {
      this.lastApplied.delete(id);
      return;
    }

    const previous = this.lastApplied.get(id);
    if (
      previous &&
      rectsEqual(previous.target, target) &&
      (previous.attempts >= MAX_TOTAL_ATTEMPTS ||
        (framesNearlyEqual(previous.lastFrame, frame) && previous.attempts >= MAX_SETTLE_ATTEMPTS))
    ) {
      return;
    }

    const sameTarget = previous !== undefined && rectsEqual(previous.target, target);
    const attempts = sameTarget ? previous.attempts + 1 : 1;
    this.lastApplied.set(id, { target, lastFrame: copyRect(frame), attempts });
    commitWindowFrame(window, target);
  }

  private cancelScheduledReflow(): void {
    if (this.reflowTimerId !== 0) {
      this.host.clearTimeout(this.reflowTimerId);
      this.reflowTimerId = 0;
    }
  }

  private emitLayoutChanged(): void {
    if (!this.layoutChangedCallback) return;
    const layout = getLayout(this.settings.currentLayout);
    const enabled = this.settings.tilingEnabled;
    if (layout.name === this.lastEmittedLayout && enabled === this.lastEmittedEnabled) return;

    this.lastEmittedLayout = layout.name;
    this.lastEmittedEnabled = enabled;
    this.layoutChangedCallback(layout.name, enabled);
  }

  private watchWindow(window: TWindow): void {
    if (this.signals.has(window)) return;

    const id = windowId(window);
    this.signals.connect(window, 'unmanaged', () => {
      this.signals.disconnect(window);
      this.state.removeWindow(id);
      this.lastApplied.delete(id);
      this.scheduleReflow();
    });
    this.signals.connect(window, 'shown', this.onScheduleReflow);
    this.signals.connect(window, 'position-changed', this.onScheduleReflow);
    this.signals.connect(window, 'size-changed', this.onScheduleReflow);
    this.signals.connect(window, 'workspace-changed', this.onForceReflow);
    this.signals.connect(window, 'notify::fullscreen', this.onForceReflow);
  }

  private focusedScopeContext(): FocusedScopeContext<TWindow> | null {
    const focused = this.host.display.focus_window;
    const rawMonitor = focused?.get_monitor();
    const monitorIndex =
      rawMonitor !== undefined && rawMonitor >= 0
        ? rawMonitor
        : this.host.layoutManager.primaryIndex;
    if (monitorIndex < 0) return null;

    const workspace = this.host.workspaceManager.get_active_workspace();
    const workspaceIndex = this.host.workspaceManager.get_active_workspace_index();
    const windows: TWindow[] = [];
    const visibleIds: string[] = [];

    for (const window of workspace.list_windows()) {
      if (
        window.get_monitor() !== monitorIndex ||
        !shouldManageWindow(window, this.host.normalWindowType)
      ) {
        continue;
      }
      const id = windowId(window);
      if (this.state.isFloating(id)) continue;
      windows.push(window);
      visibleIds.push(id);
    }

    const orderedIds = reconcileWindowOrder(
      this.state.getOrder(workspaceIndex, monitorIndex),
      visibleIds,
    );
    this.state.setOrder(workspaceIndex, monitorIndex, orderedIds);

    return {
      focused,
      focusedId: focused ? windowId(focused) : undefined,
      workspaceIndex,
      monitorIndex,
      orderedIds,
      windows,
    };
  }
}
