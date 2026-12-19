import assert from 'node:assert/strict';
import test from 'node:test';
import { fiveColumnMiddleLayout } from '../layouts/fiveColumnMiddle';
import { DEFAULT_LAYOUT_CYCLE, getLayout, isLayoutKey, LAYOUTS } from '../layouts/registry';
import { columnLayout, fullscreenLayout, tallLayout, wideLayout } from '../layouts/standard';
import { threeColumnMidFocusLayout } from '../layouts/threeColumnMidFocus';
import {
  clampMainPaneCount,
  clampRatio,
  DEFAULT_LAYOUT_STATE,
  type DynamicLayout,
  type Rect,
} from '../layouts/types';

const workArea: Rect = { x: 10, y: 20, width: 1000, height: 800 };
const ultrawide: Rect = { x: 0, y: 0, width: 2000, height: 1000 };

function windowIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `w${index + 1}`);
}

function assertRect(actual: Rect | undefined, expected: Rect): void {
  assert.ok(actual, 'expected a rectangle assignment');
  assert.deepEqual(
    {
      x: Number(actual.x.toFixed(4)),
      y: Number(actual.y.toFixed(4)),
      width: Number(actual.width.toFixed(4)),
      height: Number(actual.height.toFixed(4)),
    },
    expected,
  );
}

function assign(
  layout: DynamicLayout,
  count: number,
  area = workArea,
  state = DEFAULT_LAYOUT_STATE,
) {
  return layout.assign(windowIds(count), area, state);
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  const epsilon = 1e-6;
  return (
    a.x < b.x + b.width - epsilon &&
    a.x + a.width > b.x + epsilon &&
    a.y < b.y + b.height - epsilon &&
    a.y + a.height > b.y + epsilon
  );
}

test('Every layout returns an empty map for zero windows', () => {
  for (const layout of LAYOUTS.values()) {
    assert.equal(layout.assign([], workArea, DEFAULT_LAYOUT_STATE).size, 0);
  }
});

test('Tall gives one window the full work area and stacks secondary windows right', () => {
  assertRect(assign(tallLayout, 1).get('w1'), workArea);

  const three = assign(tallLayout, 3);
  assertRect(three.get('w1'), { x: 10, y: 20, width: 500, height: 800 });
  assertRect(three.get('w2'), { x: 510, y: 20, width: 500, height: 400 });
  assertRect(three.get('w3'), { x: 510, y: 420, width: 500, height: 400 });
});

test('Wide puts main top and secondary windows bottom', () => {
  assertRect(assign(wideLayout, 1).get('w1'), workArea);

  const three = assign(wideLayout, 3);
  assertRect(three.get('w1'), { x: 10, y: 20, width: 1000, height: 400 });
  assertRect(three.get('w2'), { x: 10, y: 420, width: 500, height: 400 });
  assertRect(three.get('w3'), { x: 510, y: 420, width: 500, height: 400 });
});

test('Column creates full-height columns', () => {
  assertRect(assign(columnLayout, 1).get('w1'), workArea);

  const three = assign(columnLayout, 3);
  assertRect(three.get('w1'), { x: 10, y: 20, width: 500, height: 800 });
  assertRect(three.get('w2'), { x: 510, y: 20, width: 250, height: 800 });
  assertRect(three.get('w3'), { x: 760, y: 20, width: 250, height: 800 });
});

test('Fullscreen assigns every window the full work area', () => {
  const three = assign(fullscreenLayout, 3);
  for (const id of ['w1', 'w2', 'w3']) assertRect(three.get(id), workArea);
});

test('Paned layouts honor mainPaneCount, mainPaneRatio, and full-pane fallback when all windows are main', () => {
  const state = { mainPaneRatio: 0.75, mainPaneCount: 2 };

  const tall = assign(tallLayout, 4, ultrawide, state);
  assertRect(tall.get('w1'), { x: 0, y: 0, width: 1500, height: 500 });
  assertRect(tall.get('w3'), { x: 1500, y: 0, width: 500, height: 500 });

  const wide = assign(wideLayout, 4, ultrawide, state);
  assertRect(wide.get('w2'), { x: 1000, y: 0, width: 1000, height: 750 });
  assertRect(wide.get('w4'), { x: 1000, y: 750, width: 1000, height: 250 });

  const column = assign(columnLayout, 4, ultrawide, state);
  assertRect(column.get('w2'), { x: 750, y: 0, width: 750, height: 1000 });
  assertRect(column.get('w4'), { x: 1750, y: 0, width: 250, height: 1000 });

  // When mainPaneCount covers all windows, main pane spans the entire work area.
  const allMain = assign(tallLayout, 2, ultrawide, { mainPaneRatio: 0.5, mainPaneCount: 5 });
  assertRect(allMain.get('w1'), { x: 0, y: 0, width: 2000, height: 500 });
  assertRect(allMain.get('w2'), { x: 0, y: 500, width: 2000, height: 500 });
});

test('3Column Mid Focus uses small-screen fallback strictly below 1400px', () => {
  const small = assign(threeColumnMidFocusLayout, 3, { x: 10, y: 20, width: 1000, height: 800 });
  assertRect(small.get('w1'), { x: 10, y: 20, width: 550, height: 800 });
  assertRect(small.get('w2'), { x: 560, y: 20, width: 450, height: 400 });
  assertRect(small.get('w3'), { x: 560, y: 420, width: 450, height: 400 });

  const atBoundary = assign(threeColumnMidFocusLayout, 3, { x: 0, y: 0, width: 1400, height: 900 });
  assertRect(atBoundary.get('w1'), { x: 266, y: 0, width: 868, height: 900 });
  assertRect(atBoundary.get('w2'), { x: 0, y: 0, width: 266, height: 900 });
  assertRect(atBoundary.get('w3'), { x: 1134, y: 0, width: 266, height: 900 });

  const belowBoundary = assign(threeColumnMidFocusLayout, 2, {
    x: 0,
    y: 0,
    width: 1399,
    height: 900,
  });
  assertRect(belowBoundary.get('w1'), { x: 0, y: 0, width: 769.45, height: 900 });
  assertRect(belowBoundary.get('w2'), { x: 769.45, y: 0, width: 629.55, height: 900 });
});

test('3Column Mid Focus centers main window and alternates left/right on wide screens', () => {
  const five = assign(threeColumnMidFocusLayout, 5, ultrawide);
  assertRect(five.get('w1'), { x: 380, y: 0, width: 1240, height: 1000 });
  assertRect(five.get('w2'), { x: 0, y: 0, width: 380, height: 500 });
  assertRect(five.get('w3'), { x: 1620, y: 0, width: 380, height: 500 });
  assertRect(five.get('w4'), { x: 0, y: 500, width: 380, height: 500 });
  assertRect(five.get('w5'), { x: 1620, y: 500, width: 380, height: 500 });
});

test('5Column Middle uses ultrawide ratios and inner-before-outer fill order', () => {
  const six = assign(fiveColumnMiddleLayout, 6, ultrawide);
  assertRect(six.get('w1'), { x: 660, y: 0, width: 680, height: 1000 });
  assertRect(six.get('w2'), { x: 260, y: 0, width: 400, height: 500 });
  assertRect(six.get('w3'), { x: 1340, y: 0, width: 400, height: 1000 });
  assertRect(six.get('w4'), { x: 0, y: 0, width: 260, height: 1000 });
  assertRect(six.get('w5'), { x: 1740, y: 0, width: 260, height: 1000 });
  assertRect(six.get('w6'), { x: 260, y: 500, width: 400, height: 500 });
});

test('clampRatio and clampMainPaneCount normalize invalid and out-of-range inputs', () => {
  assert.equal(clampRatio(Number.NaN), 0.5);
  assert.equal(clampRatio(Number.POSITIVE_INFINITY), 0.5);
  assert.equal(clampRatio(-1), 0.1);
  assert.equal(clampRatio(0.99), 0.9);
  assert.equal(clampRatio(0.65), 0.65);

  assert.equal(clampMainPaneCount(Number.NaN), 1);
  assert.equal(clampMainPaneCount(Number.NEGATIVE_INFINITY), 1);
  assert.equal(clampMainPaneCount(0), 1);
  assert.equal(clampMainPaneCount(-3), 1);
  assert.equal(clampMainPaneCount(2.9), 2);
});

test('registry validates keys and falls back to Tall on unknown keys', () => {
  for (const key of DEFAULT_LAYOUT_CYCLE) {
    assert.equal(isLayoutKey(key), true);
    assert.equal(getLayout(key).key, key);
  }
  assert.equal(isLayoutKey('nonexistent'), false);
  assert.equal(getLayout('nonexistent').key, 'tall');
});

test('non-overlapping layouts keep every tile inside workArea without overlaps', () => {
  const nonOverlapping = [
    tallLayout,
    wideLayout,
    columnLayout,
    threeColumnMidFocusLayout,
    fiveColumnMiddleLayout,
  ];
  const fullCoverage = new Set([tallLayout.key, wideLayout.key, columnLayout.key]);

  for (const layout of nonOverlapping) {
    for (const area of [workArea, ultrawide]) {
      for (const count of [1, 2, 3, 5, 8]) {
        const ids = windowIds(count);
        const result = layout.assign(ids, area, { mainPaneRatio: 0.6, mainPaneCount: 2 });
        assert.equal(result.size, count);

        const rects = ids.map((id) => {
          const r = result.get(id);
          assert.ok(r);
          assert.ok(r.width > 0 && r.height > 0);
          assert.ok(r.x >= area.x - 1e-6);
          assert.ok(r.y >= area.y - 1e-6);
          assert.ok(r.x + r.width <= area.x + area.width + 1e-6);
          assert.ok(r.y + r.height <= area.y + area.height + 1e-6);
          return r;
        });

        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i];
            const b = rects[j];
            assert.ok(a && b);
            assert.equal(rectsOverlap(a, b), false, `${layout.key} overlapped tiles ${i} and ${j}`);
          }
        }

        if (fullCoverage.has(layout.key)) {
          const totalArea = rects.reduce((sum, r) => sum + r.width * r.height, 0);
          assert.ok(Math.abs(totalArea - area.width * area.height) < 1e-4);
        }
      }
    }
  }
});
