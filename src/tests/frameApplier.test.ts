import assert from 'node:assert/strict';
import test from 'node:test';
import { tallLayout } from '../layouts/standard';
import { DEFAULT_LAYOUT_STATE, type Rect } from '../layouts/types';
import {
  applyWindowFrame,
  computeWindowFrame,
  type FrameApplicableWindow,
  framesNearlyEqual,
} from '../shell/frameApplier';

const workArea: Rect = { x: 0, y: 0, width: 1000, height: 800 };

test('computeWindowFrame snaps fractional edges with zero overlaps and zero seams', () => {
  // 3 windows in secondary pane of 800px height -> 266.6667px each.
  const assignment = tallLayout.assign(['w1', 'w2', 'w3', 'w4'], workArea, DEFAULT_LAYOUT_STATE);
  const frames = ['w2', 'w3', 'w4'].map((id) => {
    const rect = assignment.get(id);
    assert.ok(rect);
    return computeWindowFrame(rect, workArea, { innerGap: 0, outerGap: 0 });
  });

  const [top, mid, bottom] = frames;
  assert.ok(top && mid && bottom);
  assert.equal(top.y, 0);
  assert.equal(top.y + top.height, mid.y);
  assert.equal(mid.y + mid.height, bottom.y);
  assert.equal(bottom.y + bottom.height, 800);
});

test('computeWindowFrame applies outer gaps at screen edges and exact inner gaps between tiles', () => {
  const area: Rect = { x: 10, y: 32, width: 1001, height: 800 };
  const leftRect: Rect = { x: 10, y: 32, width: 500.5, height: 800 };
  const rightRect: Rect = { x: 510.5, y: 32, width: 500.5, height: 800 };

  const left = computeWindowFrame(leftRect, area, { innerGap: 5, outerGap: 8 });
  const right = computeWindowFrame(rightRect, area, { innerGap: 5, outerGap: 8 });

  assert.equal(left.x, 18);
  assert.equal(left.y, 40);
  assert.equal(right.x - (left.x + left.width), 5);
  assert.equal(area.x + area.width - (right.x + right.width), 8);
  assert.equal(area.y + area.height - (left.y + left.height), 8);
});

test('computeWindowFrame clamps negative gaps to zero and minimum dimensions to 1px', () => {
  const negativeGaps = computeWindowFrame(workArea, workArea, { innerGap: -10, outerGap: -5 });
  assert.deepEqual(negativeGaps, workArea);

  const hugeGaps = computeWindowFrame(
    { x: 0, y: 0, width: 10, height: 10 },
    { x: 0, y: 0, width: 10, height: 10 },
    { innerGap: 100, outerGap: 100 },
  );
  assert.equal(hugeGaps.width, 1);
  assert.equal(hugeGaps.height, 1);
});

test('framesNearlyEqual tolerates 1px differences and rejects >= 2px differences', () => {
  const base: Rect = { x: 10, y: 20, width: 500, height: 400 };
  assert.equal(framesNearlyEqual(base, { x: 11, y: 19, width: 501, height: 399 }), true);
  assert.equal(framesNearlyEqual(base, { x: 12, y: 20, width: 500, height: 400 }), false);
  assert.equal(framesNearlyEqual(base, { x: 10, y: 22, width: 500, height: 400 }), false);
  assert.equal(framesNearlyEqual(base, { x: 10, y: 20, width: 498, height: 400 }), false);
  assert.equal(framesNearlyEqual(base, { x: 10, y: 20, width: 500, height: 402 }), false);
});

test('applyWindowFrame skips no-op updates, unmaximizes when needed, and moves/resizes', () => {
  const calls: string[] = [];
  const createWindow = (frame: Rect, maximized = false): FrameApplicableWindow => ({
    maximizedHorizontally: maximized,
    maximizedVertically: false,
    get_frame_rect: () => frame as ReturnType<FrameApplicableWindow['get_frame_rect']>,
    unmaximize: () => {
      calls.push('unmaximize');
    },
    move_resize_frame: (userOp, x, y, width, height) => {
      calls.push(`move:${userOp}:${x},${y},${width},${height}`);
    },
  });

  // Already within 1px -> no-op.
  const skipped = applyWindowFrame(
    createWindow({ x: 1, y: 0, width: 999, height: 800 }),
    workArea,
    workArea,
    { innerGap: 0, outerGap: 0 },
  );
  assert.equal(skipped, false);
  assert.deepEqual(calls, []);

  // Maximized window gets unmaximized first, then moved.
  const applied = applyWindowFrame(
    createWindow({ x: 0, y: 0, width: 400, height: 400 }, true),
    workArea,
    workArea,
    { innerGap: 0, outerGap: 0 },
  );
  assert.equal(applied, true);
  assert.deepEqual(calls, ['unmaximize', 'move:false:0,0,1000,800']);
});
