import { assignStack, type DynamicLayout, type Rect } from './types';

const MAIN_WIDTH_RATIO = 0.62;
const SMALL_SCREEN_WIDTH = 1400;
const SMALL_SCREEN_MAIN_WIDTH_RATIO = 0.55;

/**
 * Center-focus layout ported from dotfiles-macos Amethyst configuration.
 * Falls back to a two-pane 55/45 split below 1400px where side gutters get too narrow.
 */
export const threeColumnMidFocusLayout: DynamicLayout = {
  key: '3column-mid-focus',
  name: '3Column Mid Focus',
  assign(windowIds, workArea) {
    const assignments = new Map<string, Rect>();
    const mainId = windowIds[0];
    if (mainId === undefined) return assignments;

    if (workArea.width < SMALL_SCREEN_WIDTH) {
      const mainWidth = workArea.width * SMALL_SCREEN_MAIN_WIDTH_RATIO;
      assignments.set(mainId, { ...workArea, width: mainWidth });
      if (windowIds.length > 1) {
        assignStack(
          assignments,
          windowIds.slice(1),
          {
            x: workArea.x + mainWidth,
            y: workArea.y,
            width: workArea.width - mainWidth,
            height: workArea.height,
          },
          'vertical',
        );
      }
      return assignments;
    }

    const mainWidth = workArea.width * MAIN_WIDTH_RATIO;
    const sideWidth = (workArea.width - mainWidth) / 2;
    const leftIds: string[] = [];
    const rightIds: string[] = [];
    for (let i = 1; i < windowIds.length; i += 1) {
      const id = windowIds[i];
      if (id === undefined) continue;
      if ((i - 1) % 2 === 0) leftIds.push(id);
      else rightIds.push(id);
    }

    assignStack(assignments, leftIds, { ...workArea, width: sideWidth }, 'vertical');
    assignments.set(mainId, { ...workArea, x: workArea.x + sideWidth, width: mainWidth });
    assignStack(
      assignments,
      rightIds,
      { ...workArea, x: workArea.x + sideWidth + mainWidth, width: sideWidth },
      'vertical',
    );
    return assignments;
  },
};
