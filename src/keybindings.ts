import { type KeybindingName, keybindings } from './settings';

export type BindingHandler = () => void;

export type KeybindingRegistrar = {
  add(name: KeybindingName, handler: BindingHandler): void;
  remove(name: KeybindingName): void;
};

export class Keybindings {
  private readonly registered = new Set<KeybindingName>();

  constructor(
    private readonly registrar: KeybindingRegistrar,
    private readonly handlers: Record<KeybindingName, BindingHandler>,
  ) {}

  enable(): void {
    for (const name of keybindings) {
      this.registrar.add(name, this.handlers[name]);
      this.registered.add(name);
    }
  }

  destroy(): void {
    for (const name of this.registered) {
      this.registrar.remove(name);
    }
    this.registered.clear();
  }
}
