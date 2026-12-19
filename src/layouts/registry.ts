import { fiveColumnMiddleLayout } from './fiveColumnMiddle';
import { columnLayout, fullscreenLayout, tallLayout, wideLayout } from './standard';
import { threeColumnMidFocusLayout } from './threeColumnMidFocus';
import type { DynamicLayout, LayoutKey } from './types';

export const DEFAULT_LAYOUT_KEY: LayoutKey = 'tall';

export const DEFAULT_LAYOUT_CYCLE: readonly LayoutKey[] = [
  'tall',
  'fullscreen',
  'wide',
  'column',
  '3column-mid-focus',
  '5column-middle',
];

const layouts: readonly DynamicLayout[] = [
  tallLayout,
  fullscreenLayout,
  wideLayout,
  columnLayout,
  threeColumnMidFocusLayout,
  fiveColumnMiddleLayout,
];

export const LAYOUTS = new Map<LayoutKey, DynamicLayout>(
  layouts.map((layout) => [layout.key, layout]),
);

export function isLayoutKey(value: string): value is LayoutKey {
  return LAYOUTS.has(value as LayoutKey);
}

export function getLayout(key: string): DynamicLayout {
  return LAYOUTS.get(isLayoutKey(key) ? key : DEFAULT_LAYOUT_KEY) ?? tallLayout;
}
