import {
  assignStack,
  clampMainPaneCount,
  clampRatio,
  type DynamicLayout,
  type LayoutKey,
  type Rect,
} from './types';

function createPanedLayout(options: {
  key: LayoutKey;
  name: string;
  splitAxis: 'horizontal' | 'vertical';
  stackAxis: 'horizontal' | 'vertical';
}): DynamicLayout {
  return {
    key: options.key,
    name: options.name,
    assign(windowIds, workArea, state) {
      const assignments = new Map<string, Rect>();
      if (windowIds.length === 0) return assignments;
      if (windowIds.length === 1) {
        const onlyId = windowIds[0];
        if (onlyId !== undefined) assignments.set(onlyId, { ...workArea });
        return assignments;
      }

      const mainCount = Math.min(windowIds.length, clampMainPaneCount(state.mainPaneCount));
      const mainIds = windowIds.slice(0, mainCount);
      const secondaryIds = windowIds.slice(mainCount);
      const ratio = secondaryIds.length > 0 ? clampRatio(state.mainPaneRatio) : 1;

      const mainFrame: Rect =
        options.splitAxis === 'horizontal'
          ? { ...workArea, width: workArea.width * ratio }
          : { ...workArea, height: workArea.height * ratio };
      const secondaryFrame: Rect =
        options.splitAxis === 'horizontal'
          ? {
              x: workArea.x + mainFrame.width,
              y: workArea.y,
              width: workArea.width - mainFrame.width,
              height: workArea.height,
            }
          : {
              x: workArea.x,
              y: workArea.y + mainFrame.height,
              width: workArea.width,
              height: workArea.height - mainFrame.height,
            };

      assignStack(assignments, mainIds, mainFrame, options.stackAxis);
      assignStack(assignments, secondaryIds, secondaryFrame, options.stackAxis);
      return assignments;
    },
  };
}

export const tallLayout = createPanedLayout({
  key: 'tall',
  name: 'Tall',
  splitAxis: 'horizontal',
  stackAxis: 'vertical',
});

export const wideLayout = createPanedLayout({
  key: 'wide',
  name: 'Wide',
  splitAxis: 'vertical',
  stackAxis: 'horizontal',
});

export const columnLayout = createPanedLayout({
  key: 'column',
  name: 'Column',
  splitAxis: 'horizontal',
  stackAxis: 'horizontal',
});

export const fullscreenLayout: DynamicLayout = {
  key: 'fullscreen',
  name: 'Fullscreen',
  assign(windowIds, workArea) {
    const assignments = new Map<string, Rect>();
    for (const id of windowIds) {
      assignments.set(id, { ...workArea });
    }
    return assignments;
  },
};
