import type Meta from 'gi://Meta';

const NORMAL_WINDOW_TYPE = 0;

export type FilterableWindow = Pick<
  Meta.Window,
  | 'windowType'
  | 'minimized'
  | 'get_transient_for'
  | 'is_attached_dialog'
  | 'is_override_redirect'
  | 'is_skip_taskbar'
  | 'is_fullscreen'
  | 'is_above'
  | 'is_hidden'
>;

/**
 * Conservative window eligibility filter. Excludes dialogs, transient/attached popups,
 * native fullscreen apps/media, always-on-top windows (e.g. Picture-in-Picture),
 * hidden/minimized windows, and override-redirect or skip-taskbar utility surfaces.
 */
export function shouldManageWindow(
  window: FilterableWindow,
  normalWindowType: Meta.WindowType = NORMAL_WINDOW_TYPE,
): boolean {
  return (
    window.windowType === normalWindowType &&
    !window.minimized &&
    !window.is_hidden() &&
    !window.is_fullscreen() &&
    !window.is_above() &&
    window.get_transient_for() === null &&
    !window.is_attached_dialog() &&
    !window.is_override_redirect() &&
    !window.is_skip_taskbar()
  );
}

export function windowId(window: Pick<Meta.Window, 'get_stable_sequence'>): string {
  return String(window.get_stable_sequence());
}
