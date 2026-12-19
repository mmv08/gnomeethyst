import { assignStack, type DynamicLayout, type Rect } from './types';

const COLUMN_RATIOS = [0.13, 0.2, 0.34, 0.2, 0.13] as const;
// Secondary windows fill inner columns before outer columns: innerLeft, innerRight, outerLeft, outerRight.
const FILL_ORDER = [1, 3, 0, 4] as const;

/**
 * Ultrawide five-column layout ported from dotfiles-macos Amethyst configuration.
 */
export const fiveColumnMiddleLayout: DynamicLayout = {
  key: '5column-middle',
  name: '5Column Middle',
  assign(windowIds, workArea) {
    const assignments = new Map<string, Rect>();
    const mainId = windowIds[0];
    if (mainId === undefined) return assignments;

    const frames: Rect[] = [];
    let x = workArea.x;
    for (const ratio of COLUMN_RATIOS) {
      const width = workArea.width * ratio;
      frames.push({ x, y: workArea.y, width, height: workArea.height });
      x += width;
    }

    const buckets: [string[], string[], string[], string[], string[]] = [[], [], [mainId], [], []];
    for (let i = 1; i < windowIds.length; i += 1) {
      const id = windowIds[i];
      const columnIndex = FILL_ORDER[(i - 1) % FILL_ORDER.length];
      if (id !== undefined && columnIndex !== undefined) {
        buckets[columnIndex]?.push(id);
      }
    }

    for (let columnIndex = 0; columnIndex < buckets.length; columnIndex += 1) {
      const ids = buckets[columnIndex];
      const frame = frames[columnIndex];
      if (ids && ids.length > 0 && frame) {
        assignStack(assignments, ids, frame, 'vertical');
      }
    }
    return assignments;
  },
};
