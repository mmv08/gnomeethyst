import type Meta from 'gi://Meta';
import type { Rect } from '../layouts/types';

export type GapValues = {
  innerGap: number;
  outerGap: number;
};

/**
 * Treats sub-2px frame differences as already applied so Mutter/client rounding
 * does not cause resize churn.
 */
export function framesNearlyEqual(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x - b.x) < 2 &&
    Math.abs(a.y - b.y) < 2 &&
    Math.abs(a.width - b.width) < 2 &&
    Math.abs(a.height - b.height) < 2
  );
}

/**
 * Snaps layout edges to integer pixels and applies outer/inner gaps so
 * neighboring tiles meet cleanly without 1px overlaps or seams.
 */
export function computeWindowFrame(rect: Rect, workArea: Rect, gaps: GapValues): Rect {
  const outer = Math.max(0, Math.round(gaps.outerGap));
  const inner = Math.max(0, Math.round(gaps.innerGap));

  const x1 = Math.round(rect.x);
  const y1 = Math.round(rect.y);
  const x2 = Math.round(rect.x + rect.width);
  const y2 = Math.round(rect.y + rect.height);

  const left = rect.x <= workArea.x + 1 ? outer : Math.floor(inner / 2);
  const top = rect.y <= workArea.y + 1 ? outer : Math.floor(inner / 2);
  const right =
    rect.x + rect.width >= workArea.x + workArea.width - 1 ? outer : Math.ceil(inner / 2);
  const bottom =
    rect.y + rect.height >= workArea.y + workArea.height - 1 ? outer : Math.ceil(inner / 2);

  const x = x1 + left;
  const y = y1 + top;

  return {
    x,
    y,
    width: Math.max(1, x2 - right - x),
    height: Math.max(1, y2 - bottom - y),
  };
}

export type FrameApplicableWindow = Pick<
  Meta.Window,
  | 'get_frame_rect'
  | 'maximizedHorizontally'
  | 'maximizedVertically'
  | 'unmaximize'
  | 'move_resize_frame'
>;

export function commitWindowFrame(window: FrameApplicableWindow, target: Rect): void {
  if (window.maximizedHorizontally || window.maximizedVertically) {
    window.unmaximize();
  }

  window.move_resize_frame(false, target.x, target.y, target.width, target.height);
}

export function applyWindowFrame(
  window: FrameApplicableWindow,
  rect: Rect,
  workArea: Rect,
  gaps: GapValues,
): boolean {
  const target = computeWindowFrame(rect, workArea, gaps);
  const frame = window.get_frame_rect();

  if (framesNearlyEqual(frame, target)) {
    return false;
  }

  commitWindowFrame(window, target);
  return true;
}
