import type Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { BindingHandler, KeybindingRegistrar } from '../keybindings';
import type { KeybindingName } from '../settings';
import type { ReflowHost } from './reflowController';

export function createGnomeShellHost(): ReflowHost<Meta.Window> {
  return {
    display: global.display,
    workspaceManager: global.workspace_manager,
    windowManager: global.window_manager,
    layoutManager: Main.layoutManager,
    normalWindowType: Meta.WindowType.NORMAL,
    isOverviewVisible: () => Main.overview.visible,
    getWindowActors: () => global.get_window_actors(),
    activateWindow: (window) => Main.activateWindow(window, global.get_current_time()),
    notify: (title, body) => Main.notify(title, body),
    setTimeout: (ms, callback) =>
      GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        callback();
        return GLib.SOURCE_REMOVE;
      }),
    clearTimeout: (id) => {
      GLib.source_remove(id);
    },
  };
}

export function createGnomeKeybindingRegistrar(settings: Gio.Settings): KeybindingRegistrar {
  return {
    add(name: KeybindingName, handler: BindingHandler): void {
      Main.wm.addKeybinding(
        name,
        settings,
        Meta.KeyBindingFlags.NONE,
        Shell.ActionMode.NORMAL,
        handler,
      );
    },
    remove(name: KeybindingName): void {
      Main.wm.removeKeybinding(name);
    },
  };
}
