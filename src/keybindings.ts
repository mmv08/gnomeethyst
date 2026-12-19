import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { type GnomeethystSettings, type KeybindingName, keybindings } from './settings';

export type BindingHandler = () => void;

export class Keybindings {
  private readonly registered = new Set<KeybindingName>();

  constructor(
    private readonly settings: GnomeethystSettings,
    private readonly handlers: Record<KeybindingName, BindingHandler>,
  ) {}

  enable(): void {
    for (const name of keybindings) {
      Main.wm.addKeybinding(
        name,
        this.settings.settings,
        Meta.KeyBindingFlags.NONE,
        Shell.ActionMode.NORMAL,
        this.handlers[name],
      );
      this.registered.add(name);
    }
  }

  destroy(): void {
    for (const name of this.registered) {
      Main.wm.removeKeybinding(name);
    }
    this.registered.clear();
  }
}
