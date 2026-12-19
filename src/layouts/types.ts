export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LayoutKey =
  'tall' | 'fullscreen' | 'wide' | 'column' | '3column-mid-focus' | '5column-middle';

export type LayoutState = {
  mainPaneRatio: number;
  mainPaneCount: number;
};

export interface DynamicLayout {
  key: LayoutKey;
  name: string;
  assign(windowIds: readonly string[], workArea: Rect, state: LayoutState): Map<string, Rect>;
}

export const DEFAULT_LAYOUT_STATE: LayoutState = {
  mainPaneRatio: 0.5,
  mainPaneCount: 1,
};

export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_LAYOUT_STATE.mainPaneRatio;
  return Math.min(0.9, Math.max(0.1, ratio));
}

export function clampMainPaneCount(count: number): number {
  if (!Number.isFinite(count)) return DEFAULT_LAYOUT_STATE.mainPaneCount;
  return Math.max(1, Math.floor(count));
}

export function assignStack(
  target: Map<string, Rect>,
  windowIds: readonly string[],
  frame: Rect,
  axis: 'vertical' | 'horizontal',
): void {
  if (windowIds.length === 0) return;

  const step = (axis === 'vertical' ? frame.height : frame.width) / windowIds.length;
  windowIds.forEach((id, index) => {
    target.set(
      id,
      axis === 'vertical'
        ? { x: frame.x, y: frame.y + index * step, width: frame.width, height: step }
        : { x: frame.x + index * step, y: frame.y, width: step, height: frame.height },
    );
  });
}
