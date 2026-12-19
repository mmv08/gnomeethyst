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
    const [mainId, ...rest] = windowIds;
    const assignments = new Map<string, Rect>();
    if (mainId === undefined) return assignments;

    if (workArea.width < SMALL_SCREEN_WIDTH) {
      const mainWidth = workArea.width * SMALL_SCREEN_MAIN_WIDTH_RATIO;
      assignments.set(mainId, { ...workArea, width: mainWidth });
      assignStack(
        assignments,
        rest,
        {
          x: workArea.x + mainWidth,
          y: workArea.y,
          width: workArea.width - mainWidth,
          height: workArea.height,
        },
        'vertical',
      );
      return assignments;
    }

    const mainWidth = workArea.width * MAIN_WIDTH_RATIO;
    const sideWidth = (workArea.width - mainWidth) / 2;
    const leftIds = rest.filter((_, index) => index % 2 === 0);
    const rightIds = rest.filter((_, index) => index % 2 === 1);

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
