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
    const [mainId, ...rest] = windowIds;
    const assignments = new Map<string, Rect>();
    if (mainId === undefined) return assignments;

    const frames: Rect[] = [];
    let x = workArea.x;
    for (const ratio of COLUMN_RATIOS) {
      const width = workArea.width * ratio;
      frames.push({ x, y: workArea.y, width, height: workArea.height });
      x += width;
    }

    const buckets: [string[], string[], string[], string[], string[]] = [[], [], [mainId], [], []];
    rest.forEach((id, index) => {
      const columnIndex = FILL_ORDER[index % FILL_ORDER.length];
      if (columnIndex !== undefined) buckets[columnIndex]?.push(id);
    });

    buckets.forEach((ids, columnIndex) => {
      const frame = frames[columnIndex];
      if (frame) assignStack(assignments, ids, frame, 'vertical');
    });
    return assignments;
  },
};
